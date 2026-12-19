import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { api } from '@/lib/api.ts';
import { explain } from '@/lib/errors.ts';
import { Button, Card, Field, Input, Select, Textarea } from '@/ui/primitives.tsx';

const CODE_RE = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/;

export default function NewLanguage() {
  const { game = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { status, openSignIn } = useAuth();
  const [name, setName] = useState('');
  const [nativeName, setNativeName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [fallback, setFallback] = useState('');
  const [error, setError] = useState<string | null>(null);
  const existing = useQuery({ queryKey: ['languages', game, null], queryFn: () => api.languages(game) });

  const create = useMutation({
    mutationFn: () => api.createLanguage({ game, code, name, nativeName, description, fallback: fallback || null }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['languages'] });
      void navigate(`/g/${game}/${code}/settings`);
    },
    onError: (e) => setError(explain(e)),
  });

  const codeValid = CODE_RE.test(code);
  const taken = existing.data?.some((l) => l.code === code);

  if (status === 'out') {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-xl font-semibold">Sign in to create a language</h1>
        <p className="mt-2 text-muted">Language owners can invite others, set the style guide and publish the finished set.</p>
        <Button className="mt-4" variant="primary" onClick={() => openSignIn('Sign in to create a language')}>
          Sign in
        </Button>
      </div>
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    create.mutate();
  }

  return (
    <div className="mx-auto max-w-xl px-4 py-6 sm:py-10">
      <Link to={`/g/${game}/languages`} className="text-sm text-muted hover:text-fg">← Languages</Link>
      <h1 className="mb-1 mt-2 text-2xl font-bold tracking-tight">New language</h1>
      <p className="mb-6 text-muted">A language is a set of translations for every string of the game. You can change everything except the code later.</p>
      <Card className="p-5">
        <form onSubmit={submit} className="space-y-4">
          <Field label="Name" htmlFor="nl-name" hint="Shown to everyone, e.g. “Spanish (Latin America)”.">
            <Input id="nl-name" value={name} required minLength={2} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Native name" htmlFor="nl-native" hint="Optional, e.g. “Español”.">
            <Input id="nl-native" value={nativeName} maxLength={60} onChange={(e) => setNativeName(e.target.value)} />
          </Field>
          <Field
            label="Code"
            htmlFor="nl-code"
            hint="Language code such as es, pt-br, fr-ca. Used in links and as the module folder name (modules/lang-<code>)."
            error={code && !codeValid ? 'Use letters, optionally followed by -region (e.g. pt-br).' : taken ? 'That code is already used for this game.' : null}
          >
            <Input id="nl-code" value={code} required className="font-mono" onChange={(e) => setCode(e.target.value.toLowerCase().trim())} />
          </Field>
          <Field label="Description" htmlFor="nl-desc" hint="What is this set about? Dialect, tone, goals.">
            <Textarea id="nl-desc" value={description} maxLength={500} rows={3} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Field label="Fallback language" htmlFor="nl-fb" hint="Shown as a reference on every string when yours is empty. Usually the English set.">
            <Select id="nl-fb" value={fallback} onChange={(e) => setFallback(e.target.value)}>
              <option value="">None (use original game text)</option>
              {existing.data?.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
          </Field>
          {error && (
            <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">
              {error}
            </p>
          )}
          <Button type="submit" variant="primary" size="lg" className="w-full" loading={create.isPending} disabled={!codeValid || Boolean(taken) || name.trim().length < 2}>
            Create language
          </Button>
        </form>
      </Card>
    </div>
  );
}
