import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { supabase } from '@/lib/supabase.ts';
import { Button, Spinner } from '@/ui/primitives.tsx';
import { RETURN_KEY } from './constants.ts';
import { useAuth } from './AuthProvider.tsx';

/** Landing page for OAuth redirects and e-mail links. supabase-js exchanges the `?code=` automatically. */
export default function AuthCallback() {
  const { status, openSignIn } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const message = params.get('error_description') ?? hash.get('error_description');
    if (message) setError(message.replace(/\+/g, ' '));
  }, []);

  useEffect(() => {
    if (status !== 'in') return;
    const back = sessionStorage.getItem(RETURN_KEY) ?? '/';
    sessionStorage.removeItem(RETURN_KEY);
    void navigate(back.startsWith('/') && !back.startsWith('//') ? back : '/', { replace: true });
  }, [status, navigate]);

  useEffect(() => {
    // The e-mail link only works in the browser that requested it (PKCE); otherwise ask for the code instead.
    const t = setTimeout(() => {
      void supabase.auth.getSession().then(({ data }) => {
        if (!data.session) setError((e) => e ?? "We couldn't finish signing you in. If you opened the link on another device, request a new code and type it in instead.");
      });
    }, 6000);
    return () => clearTimeout(t);
  }, []);

  if (error) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-6 py-24 text-center">
        <h1 className="text-xl font-semibold">Sign-in didn't complete</h1>
        <p className="text-sm text-muted">{error}</p>
        <Button variant="primary" onClick={() => openSignIn()}>
          Try again
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-24 text-muted">
      <Spinner className="size-8" />
      <p>Signing you in…</p>
    </div>
  );
}
