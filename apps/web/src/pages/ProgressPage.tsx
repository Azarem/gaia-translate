import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { api } from '@/lib/api.ts';
import { describeActivity } from '@/lib/describe.ts';
import { pct, timeAgo } from '@/lib/format.ts';
import { useLanguage } from '@/lib/useLanguage.ts';
import { Avatar } from '@/ui/people.tsx';
import { Card, ProgressBar, Spinner } from '@/ui/primitives.tsx';
import { NotFound } from '@/ui/Shell.tsx';

function Breakdown({ title, rows }: { title: string; rows: { name: string; total: number; with_variants: number; selected: number }[] }) {
  return (
    <Card className="p-4">
      <h2 className="mb-3 font-semibold">{title}</h2>
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.name}>
            <div className="mb-1 flex justify-between text-sm">
              <span className="truncate">{r.name}</span>
              <span className="shrink-0 text-xs text-muted">
                {r.selected}/{r.total} · {r.with_variants - r.selected > 0 ? `${r.with_variants - r.selected} pending` : 'no pending'}
              </span>
            </div>
            <div className="relative">
              <ProgressBar value={r.with_variants} total={r.total} className="absolute inset-0 opacity-40" />
              <ProgressBar value={r.selected} total={r.total} tone="good" />
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function ProgressPage() {
  const { game = '', code = '' } = useParams();
  const language = useLanguage(game, code);
  const id = language.data?.id;
  const progress = useQuery({ queryKey: ['progress', id], enabled: Boolean(id), queryFn: () => api.progress(id!) });
  const activity = useQuery({ queryKey: ['activity', id], enabled: Boolean(id), queryFn: () => api.activity(id!, 30), refetchInterval: 30_000 });

  if (language.isPending) {
    return (
      <div className="flex justify-center py-24">
        <Spinner className="size-8" />
      </div>
    );
  }
  if (!language.data) return <NotFound />;
  const p = progress.data;
  const base = `/g/${game}/${code}`;
  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-6 sm:px-6 sm:py-10">
      <div>
        <Link to={base} className="text-sm text-muted hover:text-fg">
          ← {language.data.name}
        </Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Progress</h1>
      </div>
      {!p ? (
        <Spinner />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Selected', `${pct(p.selected, p.total)}%`, `${p.selected} / ${p.total}`],
              ['With variants', `${pct(p.with_variants, p.total)}%`, `${p.with_variants} strings`],
              ['Variants', String(p.variants), 'total submitted'],
              ['Contributors', String(p.contributors), `${p.locked} locked strings`],
            ].map(([label, value, sub]) => (
              <Card key={label} className="p-4">
                <div className="text-xs text-muted">{label}</div>
                <div className="text-2xl font-semibold tabular-nums">{value}</div>
                <div className="text-xs text-muted">{sub}</div>
              </Card>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Breakdown title="By scene" rows={p.by_scene} />
            <Breakdown title="By chapter" rows={p.by_chapter} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4">
              <h2 className="mb-3 font-semibold">Top contributors</h2>
              {p.top_contributors.length === 0 && <p className="text-sm text-muted">No contributors yet.</p>}
              <ol className="space-y-2">
                {p.top_contributors.map((c, i) => (
                  <li key={c.handle}>
                    <Link to={`/u/${c.handle}`} className="flex items-center gap-3 hover:underline">
                      <span className="w-5 text-center text-sm text-muted">{i + 1}</span>
                      <Avatar person={c} size={28} />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{c.display_name}</span>
                      <span className="text-xs text-muted">
                        {c.variants} variants · {c.wins} selected
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            </Card>
            <Card className="p-4">
              <h2 className="mb-3 font-semibold">Recent activity</h2>
              {activity.isPending && <Spinner />}
              <ul className="space-y-2.5">
                {activity.data?.map((a) => (
                  <li key={a.id} className="flex items-start gap-2.5 text-sm">
                    {a.actor ? <Avatar person={a.actor} size={22} /> : <span className="size-[22px]" />}
                    <span className="min-w-0 flex-1">{describeActivity(a)}</span>
                    <span className="shrink-0 text-xs text-muted">{timeAgo(a.created_at)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
