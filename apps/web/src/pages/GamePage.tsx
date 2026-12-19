import { useQuery } from '@tanstack/react-query';
import { Globe, Lock, Plus, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { api } from '@/lib/api.ts';
import { timeAgo } from '@/lib/format.ts';
import type { LanguageCard } from '@/lib/types.ts';
import { Badge, Button, Card, EmptyState, ProgressBar, Spinner } from '@/ui/primitives.tsx';
import { InviteBanner } from './InviteBanner.tsx';
import { NotFound } from '@/ui/Shell.tsx';

function LanguageTile({ game, lang }: { game: string; lang: LanguageCard }) {
  return (
    <Link to={`/g/${game}/${lang.code}`} className="group block">
      <Card className="h-full p-4 transition-shadow group-hover:shadow-md">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate font-semibold">{lang.name}</h3>
            <p className="truncate text-sm text-muted">
              {lang.native_name ? `${lang.native_name} · ` : ''}
              <span className="font-mono text-xs">{lang.code}</span>
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap justify-end gap-1">
            {lang.visibility !== 'public' && (
              <Badge>
                <Lock className="size-3" /> {lang.visibility}
              </Badge>
            )}
            {lang.base && (
              <Badge>
                <Lock className="size-3" /> ROM
              </Badge>
            )}
            {lang.status !== 'active' && <Badge tone="warn">{lang.status}</Badge>}
            {lang.my_role && <Badge tone="brand">{lang.my_role}</Badge>}
          </div>
        </div>
        {lang.description && <p className="mt-2 line-clamp-2 text-sm text-muted">{lang.description}</p>}
        <ProgressBar className="mt-3" value={lang.selected} total={lang.total} tone="good" />
        <div className="mt-2 flex items-center justify-between text-xs text-muted">
          <span>
            {lang.selected}/{lang.total} selected · {lang.with_variants} proposed
          </span>
          <span className="flex items-center gap-1">
            <Users className="size-3.5" /> {lang.contributors}
          </span>
        </div>
        <p className="mt-1 text-xs text-muted">Updated {timeAgo(lang.updated_at)}</p>
      </Card>
    </Link>
  );
}

export default function GamePage() {
  const { game = '' } = useParams();
  const { profile, openSignIn } = useAuth();
  const [mineOnly, setMineOnly] = useState(false);
  const games = useQuery({ queryKey: ['games'], queryFn: api.games });
  const langs = useQuery({ queryKey: ['languages', game, profile?.id ?? null], queryFn: () => api.languages(game) });
  const row = games.data?.find((g) => g.slug === game);

  if (games.data && !row) return <NotFound />;
  const list = (langs.data ?? []).filter((l) => !mineOnly || l.my_role);

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-10">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{row?.name ?? game}</h1>
          <p className="text-muted">Pick a language to browse and rate strings, or start a new one.</p>
        </div>
        <div className="flex items-center gap-2">
          {profile && (
            <Button variant={mineOnly ? 'soft' : 'secondary'} onClick={() => setMineOnly((v) => !v)} aria-pressed={mineOnly}>
              My languages
            </Button>
          )}
          {profile ? (
            <Link to={`/g/${game}/new`}>
              <Button variant="primary" icon={<Plus className="size-4" />}>New language</Button>
            </Link>
          ) : (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => openSignIn('Sign in to create a language')}>
              New language
            </Button>
          )}
        </div>
      </div>
      <InviteBanner />
      {langs.isPending && (
        <div className="flex justify-center py-16">
          <Spinner className="size-7" />
        </div>
      )}
      {langs.isError && <EmptyState title="Couldn't load languages">Please try again.</EmptyState>}
      {langs.data && list.length === 0 && (
        <EmptyState icon={<Globe className="size-8" />} title={mineOnly ? "You're not in any language yet" : 'No languages yet'}>
          Start the first one: choose a name and a code, and you can invite others right away.
        </EmptyState>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((l) => (
          <LanguageTile key={l.id} game={game} lang={l} />
        ))}
      </div>
    </div>
  );
}
