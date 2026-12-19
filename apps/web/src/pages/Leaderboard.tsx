import { useQuery } from '@tanstack/react-query';
import { Trophy } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '@/lib/api.ts';
import { Avatar, Level } from '@/ui/people.tsx';
import { Card, EmptyState, Spinner } from '@/ui/primitives.tsx';
import clsx from 'clsx';

export default function Leaderboard() {
  const [period, setPeriod] = useState<'all' | 'week'>('week');
  const rows = useQuery({ queryKey: ['leaderboard', period], queryFn: () => api.leaderboard(null, period), staleTime: 60_000 });
  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:py-10">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Trophy className="size-6 text-gold" /> Leaderboard
        </h1>
        <div className="flex rounded-lg border border-line p-0.5 text-sm" role="group" aria-label="Period">
          {(['week', 'all'] as const).map((p) => (
            <button key={p} aria-pressed={period === p} onClick={() => setPeriod(p)} className={clsx('rounded-md px-3 py-1', period === p ? 'bg-brand-soft font-medium text-brand' : 'text-muted')}>
              {p === 'week' ? 'This week' : 'All time'}
            </button>
          ))}
        </div>
      </div>
      {rows.isPending && (
        <div className="flex justify-center py-12">
          <Spinner className="size-7" />
        </div>
      )}
      {rows.data?.length === 0 && <EmptyState title="No activity yet">Submit or vote on a variant to earn XP.</EmptyState>}
      <Card className="divide-y divide-line">
        {rows.data?.map((r, i) => (
          <Link key={r.handle} to={`/u/${r.handle}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
            <span className={clsx('w-6 text-center text-sm font-semibold tabular-nums', i < 3 ? 'text-gold' : 'text-muted')}>{i + 1}</span>
            <Avatar person={r} size={34} />
            <span className="min-w-0 flex-1 truncate font-medium">{r.display_name}</span>
            <Level xp={r.xp} />
            <span className="w-16 text-right text-sm tabular-nums text-muted">{r.xp} XP</span>
          </Link>
        ))}
      </Card>
    </div>
  );
}
