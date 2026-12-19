import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '@/lib/api.ts';
import { backendConfigured, supabase } from '@/lib/supabase.ts';
import type { MyProfile } from '@/lib/types.ts';
import { OnboardingDialog } from './OnboardingDialog.tsx';
import { SignInDialog } from './SignInDialog.tsx';

type Status = 'loading' | 'out' | 'in';

interface AuthContextValue {
  status: Status;
  session: Session | null;
  profile: MyProfile | null;
  /** Re-reads the profile (after settings changes). */
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Opens the sign-in dialog; `reason` explains why ("Sign in to vote"). */
  openSignIn: (reason?: string) => void;
}

const Ctx = createContext<AuthContextValue | null>(null);


export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(!backendConfigured);
  const [signInOpen, setSignInOpen] = useState(false);
  const [reason, setReason] = useState<string | undefined>();
  const synced = useRef<string | null>(null);

  useEffect(() => {
    if (!backendConfigured) return;
    let cancelled = false;
    void supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return;
      setSession(data.session);
      setReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setReady(true);
      if (next) setSignInOpen(false);
      if (!next) qc.removeQueries({ queryKey: ['me'] });
    });
    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, [qc]);

  const userId = session?.user.id ?? null;
  const profileQuery = useQuery({
    queryKey: ['me', userId],
    enabled: Boolean(userId),
    staleTime: 60_000,
    queryFn: async () => {
      // Provider identifiers (Discord id, GitHub login) are copied once per session; failures are not fatal.
      if (synced.current !== userId) {
        synced.current = userId;
        await api.syncIdentities().catch(() => undefined);
      }
      return api.myProfile();
    },
  });

  const refreshProfile = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ['me'] });
  }, [qc]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    qc.clear();
  }, [qc]);

  const openSignIn = useCallback((why?: string) => {
    setReason(why);
    setSignInOpen(true);
  }, []);

  const status: Status = !ready ? 'loading' : session ? 'in' : 'out';
  const profile = profileQuery.data ?? null;

  const value = useMemo<AuthContextValue>(
    () => ({ status, session, profile, refreshProfile, signOut, openSignIn }),
    [status, session, profile, refreshProfile, signOut, openSignIn],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <SignInDialog open={signInOpen} onOpenChange={setSignInOpen} reason={reason} />
      {profile && !profile.settings.onboarded && <OnboardingDialog profile={profile} onDone={refreshProfile} />}
    </Ctx.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}

/** Returns a wrapper that runs `action` when signed in and otherwise opens the sign-in dialog. */
export function useRequireAuth() {
  const { status, openSignIn } = useAuth();
  return useCallback(
    <A extends unknown[]>(reason: string, action: (...args: A) => void) =>
      (...args: A) => {
        if (status === 'in') action(...args);
        else openSignIn(reason);
      },
    [status, openSignIn],
  );
}
