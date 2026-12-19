import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api.ts';
import { explain } from '@/lib/errors.ts';
import type { MyProfile } from '@/lib/types.ts';
import { Button, Dialog, Field, Input } from '@/ui/primitives.tsx';

/** First sign-in: confirm the generated handle and display name. Shown until completed. */
export function OnboardingDialog({ profile, onDone }: { profile: MyProfile; onDone: () => Promise<void> }) {
  const [handle, setHandle] = useState(profile.handle);
  const [name, setName] = useState(profile.display_name);
  const [credit, setCredit] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.completeOnboarding(handle, name, credit);
      await onDone();
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={() => undefined} title="Welcome! Pick how you appear" description="You can change this later in your settings.">
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label="Display name" htmlFor="ob-name">
          <Input id="ob-name" value={name} maxLength={40} required onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Handle" htmlFor="ob-handle" hint="Used in links and @mentions: a-z, 0-9, underscore." error={error}>
          <Input id="ob-handle" value={handle} minLength={3} maxLength={24} required pattern="[a-z0-9_]{3,24}" onChange={(e) => setHandle(e.target.value.toLowerCase())} />
        </Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={credit} onChange={(e) => setCredit(e.target.checked)} />
          <span>
            Credit me by name in published language bundles.
            <span className="block text-xs text-muted">Credits list your display name next to the languages you contribute winning translations to.</span>
          </span>
        </label>
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>
          Continue
        </Button>
      </form>
    </Dialog>
  );
}
