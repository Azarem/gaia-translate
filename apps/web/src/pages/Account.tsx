import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Provider, UserIdentity } from '@supabase/supabase-js';
import { Download, Link2, Unlink } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { RETURN_KEY } from '@/auth/constants.ts';
import { api } from '@/lib/api.ts';
import { explain } from '@/lib/errors.ts';
import { downloadFile } from '@/lib/format.ts';
import { supabase } from '@/lib/supabase.ts';
import { Avatar } from '@/ui/people.tsx';
import { Button, Card, Dialog, Field, Input, Textarea } from '@/ui/primitives.tsx';
import { useToast } from '@/ui/toast.tsx';

const PROVIDERS: { id: Extract<Provider, 'google' | 'github' | 'discord'>; label: string }[] = [
  { id: 'google', label: 'Google' },
  { id: 'github', label: 'GitHub' },
  { id: 'discord', label: 'Discord' },
];

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Card className="p-5">
      <h2 className="text-lg font-semibold">{title}</h2>
      {description && <p className="mb-4 mt-0.5 text-sm text-muted">{description}</p>}
      <div className={description ? '' : 'mt-4'}>{children}</div>
    </Card>
  );
}

function ProfileForm() {
  const { profile, refreshProfile } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(profile?.display_name ?? '');
  const [handle, setHandle] = useState(profile?.handle ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.updateProfile(profile!.id, { display_name: name.trim(), handle, bio }),
    onSuccess: async () => {
      setError(null);
      await refreshProfile();
      toast.show('Profile saved.', 'success');
    },
    onError: (e) => setError(explain(e)),
  });
  if (!profile) return null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <Section title="Profile">
      <form onSubmit={submit} className="space-y-4">
        <div className="flex items-center gap-3">
          <Avatar person={profile} size={48} />
          <p className="text-xs text-muted">Your picture comes from the account you signed in with.</p>
        </div>
        <Field label="Display name" htmlFor="acc-name">
          <Input id="acc-name" value={name} maxLength={40} required onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Handle" htmlFor="acc-handle" hint="Your profile lives at /u/handle." error={error}>
          <Input id="acc-handle" value={handle} pattern="[a-z0-9_]{3,24}" required onChange={(e) => setHandle(e.target.value.toLowerCase())} />
        </Field>
        <Field label="Bio" htmlFor="acc-bio">
          <Textarea id="acc-bio" value={bio} rows={3} maxLength={280} onChange={(e) => setBio(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" loading={save.isPending}>
          Save profile
        </Button>
      </form>
    </Section>
  );
}

function Preferences() {
  const { profile, refreshProfile } = useAuth();
  const toast = useToast();
  const save = useMutation({
    mutationFn: (patch: Parameters<typeof api.updateSettings>[0]) => api.updateSettings(patch),
    onSuccess: async () => {
      await refreshProfile();
    },
    onError: (e) => toast.error(e),
  });
  if (!profile) return null;
  const prefs = profile.settings.notify_prefs;
  return (
    <Section title="Notifications and credit">
      <div className="space-y-3 text-sm">
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-1" checked={prefs.inapp} onChange={(e) => save.mutate({ notify_prefs: { ...prefs, inapp: e.target.checked } })} />
          <span>
            In-app notifications
            <span className="block text-xs text-muted">Replies, votes milestones, selections and invitations appear under the bell.</span>
          </span>
        </label>
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-1" checked={prefs.email_digest} onChange={(e) => save.mutate({ notify_prefs: { ...prefs, email_digest: e.target.checked } })} />
          <span>
            Daily e-mail digest
            <span className="block text-xs text-muted">One e-mail per day, only when something new happened. Never marketing.</span>
          </span>
        </label>
        <label className="flex items-start gap-3">
          <input type="checkbox" className="mt-1" checked={profile.settings.credit_opt_in} onChange={(e) => save.mutate({ credit: e.target.checked })} />
          <span>
            Credit me by name in published bundles
            <span className="block text-xs text-muted">Otherwise your winning lines are credited to “Community”.</span>
          </span>
        </label>
      </div>
    </Section>
  );
}

function SignInMethods() {
  const { session } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const identities = useQuery({
    queryKey: ['identities', session?.user.id],
    enabled: Boolean(session),
    queryFn: async () => {
      const { data, error } = await supabase.auth.getUserIdentities();
      if (error) throw error;
      return data.identities;
    },
  });
  const unlink = useMutation({
    mutationFn: async (identity: UserIdentity) => {
      const { error } = await supabase.auth.unlinkIdentity(identity);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['identities'] }),
    onError: (e) => toast.error(e),
  });
  const link = async (provider: (typeof PROVIDERS)[number]['id']) => {
    sessionStorage.setItem(RETURN_KEY, '/me');
    const { error } = await supabase.auth.linkIdentity({ provider, options: { redirectTo: `${window.location.origin}/auth/callback` } });
    if (error) toast.error(error);
  };
  const list = identities.data ?? [];
  const has = (p: string) => list.find((i) => i.provider === p);
  return (
    <Section title="Sign-in methods" description="Link several so you can always get back in. Your E-mail address works with one-time codes.">
      <ul className="divide-y divide-line">
        {list.find((i) => i.provider === 'email') && (
          <li className="flex items-center justify-between py-2.5 text-sm">
            <span>
              E-mail <span className="text-muted">({session?.user.email})</span>
            </span>
            <span className="text-xs text-muted">One-time code</span>
          </li>
        )}
        {PROVIDERS.map((p) => {
          const id = has(p.id);
          return (
            <li key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <span>{p.label}</span>
              {id ? (
                <Button size="sm" variant="ghost" icon={<Unlink className="size-4" />} disabled={list.length < 2} loading={unlink.isPending} onClick={() => unlink.mutate(id)} title={list.length < 2 ? 'Keep at least one way to sign in' : undefined}>
                  Unlink
                </Button>
              ) : (
                <Button size="sm" icon={<Link2 className="size-4" />} onClick={() => void link(p.id)}>
                  Link
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function DataAndDeletion() {
  const { profile, signOut } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState('');
  const exportData = useMutation({
    mutationFn: () => api.exportMyData(profile!.id),
    onSuccess: (data) => downloadFile(`gaia-translate-${profile!.handle}.json`, JSON.stringify(data, null, 2)),
    onError: (e) => toast.error(e),
  });
  const remove = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.functions.invoke('delete-account', { body: { confirm: 'DELETE' } });
      if (error) throw error;
    },
    onSuccess: async () => {
      await signOut();
      toast.show('Your account was deleted.', 'success');
      void navigate('/', { replace: true });
    },
    onError: (e) => toast.error(e),
  });
  if (!profile) return null;
  return (
    <Section title="Your data" description="Download everything we store about your contributions, or delete your account.">
      <div className="flex flex-wrap gap-2">
        <Button icon={<Download className="size-4" />} loading={exportData.isPending} onClick={() => exportData.mutate()}>
          Download my data
        </Button>
        <Button variant="danger" onClick={() => setOpen(true)}>
          Delete account
        </Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen} title="Delete your account?" description="This cannot be undone.">
        <div className="space-y-3 text-sm">
          <ul className="list-disc space-y-1 pl-5 text-muted">
            <li>Your sign-in and profile are removed and your name disappears from your contributions.</li>
            <li>Your variants stay in their languages as “Former contributor”, because other people may have voted on them.</li>
            <li>Languages you own pass to a maintainer or contributor. Without one, they are archived.</li>
          </ul>
          <Field label="Type DELETE to confirm" htmlFor="del-confirm">
            <Input id="del-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
          </Field>
          <Button variant="danger" className="w-full" disabled={confirm !== 'DELETE'} loading={remove.isPending} onClick={() => remove.mutate()}>
            Permanently delete my account
          </Button>
        </div>
      </Dialog>
    </Section>
  );
}

export default function Account() {
  const { status, openSignIn } = useAuth();
  if (status === 'out') {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-xl font-semibold">Sign in to manage your account</h1>
        <Button className="mt-4" variant="primary" onClick={() => openSignIn()}>
          Sign in
        </Button>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-2xl space-y-4 px-4 py-6 sm:py-10">
      <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
      <ProfileForm />
      <Preferences />
      <SignInMethods />
      <DataAndDeletion />
    </div>
  );
}
