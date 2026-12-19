import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Languages, MessageSquareText, Users } from 'lucide-react';
import { Link } from 'react-router';
import { api } from '@/lib/api.ts';
import { backendConfigured } from '@/lib/supabase.ts';
import { Badge, Card, EmptyState, Spinner } from '@/ui/primitives.tsx';
import { InviteBanner } from './InviteBanner.tsx';

function GameCard({ slug, name }: { slug: string; name: string }) {
  const langs = useQuery({ queryKey: ['languages', slug], queryFn: () => api.languages(slug) });
  const list = langs.data ?? [];
  const contributors = list.reduce((n, l) => n + l.contributors, 0);
  return (
    <Link to={`/g/${slug}`} className="group block">
      <Card className="h-full p-5 transition-shadow group-hover:shadow-md">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{name}</h2>
            <p className="mt-1 text-sm text-muted">Community translation sets for every string in the game.</p>
          </div>
          <ArrowRight className="mt-1 size-5 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-brand" />
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Badge><Languages className="size-3.5" /> {langs.isPending ? '…' : list.length} languages</Badge>
          <Badge><Users className="size-3.5" /> {langs.isPending ? '…' : contributors} contributors</Badge>
        </div>
        {list.length > 0 && (
          <ul className="mt-4 space-y-1.5 text-sm">
            {list.slice(0, 3).map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2">
                <span className="truncate">{l.name}</span>
                <span className="shrink-0 text-xs text-muted">{l.total ? Math.round((l.selected / l.total) * 100) : 0}% done</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Link>
  );
}

export default function Home() {
  const games = useQuery({ queryKey: ['games'], queryFn: api.games, enabled: backendConfigured });
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <section className="mb-8 max-w-2xl">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Translate classic games, together.</h1>
        <p className="mt-3 text-lg text-muted">
          Propose wording, vote on the best lines and publish a finished language set straight to the retranslation project.
        </p>
      </section>
      <InviteBanner />
      {games.isPending && backendConfigured && (
        <div className="flex justify-center py-16">
          <Spinner className="size-7" />
        </div>
      )}
      {games.isError && <EmptyState title="Couldn't load the games">Please try again in a moment.</EmptyState>}
      {games.data && (
        <div className="grid gap-4 sm:grid-cols-2">
          {games.data.map((g) => (
            <GameCard key={g.id} slug={g.slug} name={g.name} />
          ))}
        </div>
      )}
      <section className="mt-12 grid gap-4 sm:grid-cols-3">
        {[
          ['Browse and rate', 'Every string has community variants. Vote up the lines that read best.'],
          ['Add your own', 'One variant per string per language, with a live check against the game rules.'],
          ['Publish', 'Maintainers bundle the winners into a pull request for the retranslation repo.'],
        ].map(([title, body]) => (
          <div key={title} className="flex gap-3">
            <MessageSquareText className="mt-0.5 size-5 shrink-0 text-brand" />
            <div>
              <h3 className="font-medium">{title}</h3>
              <p className="text-sm text-muted">{body}</p>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
