import { useQuery } from '@tanstack/react-query';
import { Award, CheckCircle2, ThumbsUp, Type } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { levelOf } from '@gaia-translate/shared';
import { api } from '@/lib/api.ts';
import { timeAgo } from '@/lib/format.ts';
import { NotFound } from '@/ui/Shell.tsx';
import { Avatar } from '@/ui/people.tsx';
import { Badge, Card, ProgressBar, Spinner } from '@/ui/primitives.tsx';

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return (
    <Card className="flex items-center gap-3 p-3.5">
      <span className="text-brand">{icon}</span>
      <div>
        <div className="text-xl font-semibold tabular-nums">{value.toLocaleString()}</div>
        <div className="text-xs text-muted">{label}</div>
      </div>
    </Card>
  );
}

export default function Profile() {
  const { handle = '' } = useParams();
  const profile = useQuery({ queryKey: ['profile', handle], queryFn: () => api.publicProfile(handle) });
  if (profile.isPending) {
    return (
      <div className="flex justify-center py-24">
        <Spinner className="size-8" />
      </div>
    );
  }
  const p = profile.data;
  if (!p) return <NotFound />;
  const lvl = levelOf(p.xp);
  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 py-6 sm:py-10">
      <div className="flex items-center gap-4">
        <Avatar person={p} size={72} />
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold tracking-tight">{p.deleted ? 'Former contributor' : p.display_name}</h1>
          <p className="text-sm text-muted">
            @{p.handle} · joined {timeAgo(p.created_at)}
            {p.role === 'admin' && <Badge tone="brand" className="ml-2">Admin</Badge>}
          </p>
        </div>
      </div>
      {p.bio && <p className="whitespace-pre-wrap text-sm">{p.bio}</p>}
      <Card className="p-4">
        <div className="mb-2 flex items-baseline justify-between">
          <span className="font-semibold">Level {lvl.level}</span>
          <span className="text-xs text-muted">
            {p.xp} XP · {lvl.next - lvl.into} to next level
          </span>
        </div>
        <ProgressBar value={lvl.into} total={lvl.next} />
      </Card>
      <div className="grid grid-cols-3 gap-3">
        <Stat icon={<Type className="size-5" />} label="Variants" value={p.variants} />
        <Stat icon={<Award className="size-5" />} label="Selected" value={p.wins} />
        <Stat icon={<ThumbsUp className="size-5" />} label="Votes cast" value={p.votes} />
      </div>
      {p.languages.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Languages</h2>
          <div className="flex flex-wrap gap-2">
            {p.languages.map((l) => (
              <Link key={l.id} to={`/g/${l.game}/${l.code}`}>
                <Badge tone="neutral" className="px-3 py-1 text-sm">
                  {l.name} · {l.role} · {l.variants}
                </Badge>
              </Link>
            ))}
          </div>
        </section>
      )}
      {p.recent.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Recent contributions</h2>
          <Card className="divide-y divide-line">
            {p.recent.map((r) => (
              <Link key={`${r.language_id}-${r.key}-${r.created_at}`} to={`/g/${r.game}/${r.code}/s/${r.key}`} className="block px-4 py-3 hover:bg-surface-2">
                <div className="mb-0.5 flex items-center gap-2 text-xs text-muted">
                  <span className="font-mono">{r.key}</span>
                  <span>{r.language}</span>
                  <span className="ml-auto">{timeAgo(r.created_at)}</span>
                  {r.selected && (
                    <span className="flex items-center gap-1 text-good">
                      <CheckCircle2 className="size-3.5" /> selected
                    </span>
                  )}
                </div>
                <p className="line-clamp-2 text-sm">{r.text}</p>
              </Link>
            ))}
          </Card>
        </section>
      )}
    </div>
  );
}
