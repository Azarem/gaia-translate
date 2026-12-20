import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { isValidLanguageCode, isValidLocale } from '@gaia-translate/shared';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { api } from '@/lib/api.ts';
import { explain } from '@/lib/errors.ts';
import { Button, Card, Field, Input, Select, Textarea } from '@/ui/primitives.tsx';

/** Link name suggested from the set's name: "Spanish (Latin America)" → "spanish-latin-america". */
function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

/** Languages offered in the picker; any other BCP 47 tag can be typed. */
const LOCALES: { tag: string; name: string }[] = [
  { tag: 'en', name: 'English' },
  { tag: 'ja', name: 'Japanese' },
  { tag: 'es', name: 'Spanish' },
  { tag: 'fr', name: 'French' },
  { tag: 'de', name: 'German' },
  { tag: 'it', name: 'Italian' },
  { tag: 'pt-br', name: 'Portuguese (Brazil)' },
  { tag: 'ru', name: 'Russian' },
  { tag: 'zh', name: 'Chinese' },
  { tag: 'ko', name: 'Korean' },
];

/** Debounced server check that no set of this game, private ones included, uses the code. */
function useCodeAvailable(game: string, code: string) {
  const [debounced, setDebounced] = useState(code);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(code), 300);
    return () => clearTimeout(t);
  }, [code]);
  const q = useQuery({
    queryKey: ['language-code-available', game, debounced],
    enabled: isValidLanguageCode(debounced),
    queryFn: () => api.languageCodeAvailable(game, debounced),
    staleTime: 30_000,
  });
  if (!isValidLanguageCode(code) || debounced !== code || q.isPending) return undefined;
  return q.data;
}

export default function NewLanguage() {
  const { game = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { status, openSignIn } = useAuth();
  const [name, setName] = useState('');
  const [nativeName, setNativeName] = useState('');
  const [code, setCode] = useState('');
  const [codeEdited, setCodeEdited] = useState(false);
  const [locale, setLocale] = useState('en');
  const [description, setDescription] = useState('');
  const [fallback, setFallback] = useState('');
  const [error, setError] = useState<string | null>(null);
  const existing = useQuery({ queryKey: ['languages', game, null], queryFn: () => api.languages(game) });

  const create = useMutation({
    mutationFn: () => api.createLanguage({ game, code, locale, name, nativeName, description, fallback: fallback || null }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['languages'] });
      void navigate(`/g/${game}/${code}/settings`);
    },
    onError: (e) => setError(explain(e)),
  });

  const codeValid = isValidLanguageCode(code);
  const available = useCodeAvailable(game, code);
  const taken = available === false;
  const localeValid = isValidLocale(locale);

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
      <p className="mb-6 text-muted">A language is a set of translations for every string of the game. You can change everything except the link name and language later.</p>
      <Card className="p-5">
        <form onSubmit={submit} className="space-y-4">
          <Field label="Name" htmlFor="nl-name" hint="Shown to everyone, e.g. “Spanish (Latin America)”.">
            <Input
              id="nl-name"
              value={name}
              required
              minLength={2}
              maxLength={60}
              onChange={(e) => {
                setName(e.target.value);
                if (!codeEdited) setCode(slugify(e.target.value));
              }}
            />
          </Field>
          <Field label="Native name" htmlFor="nl-native" hint="Optional, e.g. “Español”.">
            <Input id="nl-native" value={nativeName} maxLength={60} onChange={(e) => setNativeName(e.target.value)} />
          </Field>
          <Field
            label="Link name"
            htmlFor="nl-code"
            hint={
              available
                ? `Available. Links use /g/${game}/${code}, and published files go to modules/lang-${code}.`
                : 'Unique name for this set, such as spanish-casual. Used in links and as the module folder (modules/lang-<name>).'
            }
            error={code && !codeValid ? 'Use lower-case letters, digits and single hyphens, 2–40 characters.' : taken ? 'Another set of this game already uses that name.' : null}
          >
            <Input
              id="nl-code"
              value={code}
              required
              maxLength={40}
              className="font-mono"
              onChange={(e) => {
                setCode(e.target.value.toLowerCase().replace(/\s+/g, '-'));
                setCodeEdited(true);
              }}
            />
          </Field>
          <Field
            label="Language"
            htmlFor="nl-locale"
            hint="The language the set is written in, as a code (en, ja, pt-br). Japanese sets preview with the Japanese game font."
            error={locale && !localeValid ? 'Use a language code such as es or pt-br.' : null}
          >
            <Input id="nl-locale" value={locale} required list="nl-locales" className="font-mono" onChange={(e) => setLocale(e.target.value.toLowerCase().trim())} />
            <datalist id="nl-locales">
              {LOCALES.map((l) => (
                <option key={l.tag} value={l.tag}>
                  {l.name}
                </option>
              ))}
            </datalist>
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
          <Button type="submit" variant="primary" size="lg" className="w-full" loading={create.isPending} disabled={!codeValid || available !== true || !localeValid || name.trim().length < 2}>
            Create language
          </Button>
        </form>
      </Card>
    </div>
  );
}
