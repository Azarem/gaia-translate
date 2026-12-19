import type { Provider } from '@supabase/supabase-js';
import { ArrowLeft, Mail, MessageCircle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { explain } from '@/lib/errors.ts';
import { supabase, turnstileSiteKey } from '@/lib/supabase.ts';
import { Button, Dialog, Field, Input } from '@/ui/primitives.tsx';
import { Turnstile } from './Turnstile.tsx';
import { RETURN_KEY } from './constants.ts';

const callbackUrl = () => `${window.location.origin}/auth/callback`;

function GitHubMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden>
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

const PROVIDERS: { id: Extract<Provider, 'google' | 'github' | 'discord'>; label: string; icon: ReactNode }[] = [
  { id: 'google', label: 'Continue with Google', icon: <span className="grid size-5 place-items-center text-base font-bold text-[#4285f4]">G</span> },
  { id: 'github', label: 'Continue with GitHub', icon: <GitHubMark /> },
  { id: 'discord', label: 'Continue with Discord', icon: <MessageCircle className="size-5 text-[#5865f2]" /> },
];

export function SignInDialog({ open, onOpenChange, reason }: { open: boolean; onOpenChange: (o: boolean) => void; reason?: string }) {
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [captcha, setCaptcha] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setStep('email');
      setCode('');
      setError(null);
      setBusy(false);
    }
  }, [open]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    if (step === 'code') codeRef.current?.focus();
  }, [step]);

  const remember = () => sessionStorage.setItem(RETURN_KEY, window.location.pathname + window.location.search);

  async function sendCode(e?: FormEvent) {
    e?.preventDefault();
    setError(null);
    if (turnstileSiteKey && !captcha) {
      setError('Please complete the check below.');
      return;
    }
    setBusy(true);
    remember();
    const { error: err } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: true, emailRedirectTo: callbackUrl(), captchaToken: captcha },
    });
    setBusy(false);
    if (err) {
      setError(err.message);
      return;
    }
    setStep('code');
    setCooldown(30);
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const { error: err } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' });
    setBusy(false);
    if (err) setError(/expired|invalid/i.test(err.message) ? 'That code is wrong or has expired. Request a new one.' : explain(err));
  }

  async function oauth(provider: Provider) {
    setError(null);
    remember();
    const { error: err } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: callbackUrl() } });
    if (err) setError(err.message);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Sign in to Gaia Translate" description={reason ?? 'No password needed.'}>
      {step === 'email' ? (
        <div className="space-y-5">
          <div className="space-y-2">
            {PROVIDERS.map((p) => (
              <Button key={p.id} variant="secondary" size="lg" className="w-full justify-start" icon={p.icon} onClick={() => void oauth(p.id)}>
                {p.label}
              </Button>
            ))}
          </div>
          <div className="flex items-center gap-3 text-xs uppercase tracking-wide text-muted">
            <span className="h-px flex-1 bg-line" /> or use your e-mail <span className="h-px flex-1 bg-line" />
          </div>
          <form onSubmit={(e) => void sendCode(e)} className="space-y-3">
            <Field label="E-mail address" htmlFor="signin-email" error={error}>
              <Input id="signin-email" type="email" autoComplete="email" inputMode="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            {turnstileSiteKey && <Turnstile siteKey={turnstileSiteKey} onToken={setCaptcha} />}
            <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} icon={<Mail className="size-4" />}>
              E-mail me a sign-in code
            </Button>
            <p className="text-center text-xs text-muted">We send a 6-digit code and a one-click link. New here? An account is created automatically.</p>
          </form>
        </div>
      ) : (
        <form onSubmit={(e) => void verify(e)} className="space-y-4">
          <button type="button" onClick={() => setStep('email')} className="flex items-center gap-1 text-sm text-muted hover:text-fg">
            <ArrowLeft className="size-4" /> Use a different e-mail
          </button>
          <p className="text-sm">
            We sent a code to <strong>{email}</strong>. Enter it below, or click the link in the e-mail (same browser).
          </p>
          <Field label="6-digit code" htmlFor="signin-code" error={error}>
            <Input
              id="signin-code"
              ref={codeRef}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              className="h-14 text-center font-mono text-2xl tracking-[0.5em]"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
          </Field>
          <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} disabled={code.length !== 6}>
            Sign in
          </Button>
          <Button variant="ghost" className="w-full" disabled={cooldown > 0 || busy} onClick={() => void sendCode()}>
            {cooldown > 0 ? `Send a new code in ${cooldown}s` : 'Send a new code'}
          </Button>
        </form>
      )}
    </Dialog>
  );
}
