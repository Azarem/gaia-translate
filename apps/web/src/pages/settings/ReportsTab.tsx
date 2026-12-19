import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, EyeOff, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '@/lib/api.ts';
import { timeAgo } from '@/lib/format.ts';
import { Badge, Button, Card, EmptyState, Select, Spinner } from '@/ui/primitives.tsx';
import { useToast } from '@/ui/toast.tsx';
import { Panel, type TabProps } from './shared.tsx';

export function ReportsTab({ language, game }: TabProps) {
  const qc = useQueryClient();
  const toast = useToast();
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const reports = useQuery({ queryKey: ['reports', language.id, filter], queryFn: () => api.reports(language.id, filter) });
  const resolve = useMutation({
    mutationFn: (v: { id: string; action: 'dismiss' | 'hide' | 'resolve' }) => api.resolveReport(v.id, v.action),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['reports', language.id] });
      await qc.invalidateQueries({ queryKey: ['detail', language.id] });
    },
    onError: (e) => toast.error(e),
  });
  return (
    <Panel
      title="Reports"
      description="Content that community members flagged. Hiding removes it from everyone but its author and the team; the reporter is notified either way."
    >
      <div className="mb-3 flex justify-end">
        <Select aria-label="Filter reports" className="h-8 w-auto text-xs" value={filter} onChange={(e) => setFilter(e.target.value as 'open' | 'all')}>
          <option value="open">Open</option>
          <option value="all">All</option>
        </Select>
      </div>
      {reports.isPending && <Spinner />}
      {reports.data?.length === 0 && <EmptyState icon={<CheckCircle2 className="size-8" />} title="Nothing to review" />}
      <div className="space-y-3">
        {reports.data?.map((r) => (
          <Card key={r.id} className="space-y-2 p-3.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <Badge tone={r.status === 'open' ? 'warn' : 'neutral'}>{r.status}</Badge>
              <span>
                {r.target_type} · reported {timeAgo(r.created_at)}
                {r.reporter ? ` by @${r.reporter.handle}` : ''}
              </span>
              {r.string_key && (
                <Link className="ml-auto font-mono text-brand hover:underline" to={`/g/${game}/${language.code}/s/${r.string_key}`}>
                  {r.string_key}
                </Link>
              )}
            </div>
            <blockquote className="rounded-lg bg-surface-2 p-2.5 text-sm">
              {r.content ?? <em className="text-muted">Content is no longer available.</em>}
              {r.content_author && <div className="mt-1 text-xs text-muted">by @{r.content_author.handle}</div>}
            </blockquote>
            <p className="text-sm">
              <span className="text-muted">Reason:</span> {r.reason}
            </p>
            {r.status === 'open' ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="danger" icon={<EyeOff className="size-4" />} loading={resolve.isPending} onClick={() => resolve.mutate({ id: r.id, action: 'hide' })}>
                  Hide content
                </Button>
                <Button size="sm" icon={<CheckCircle2 className="size-4" />} onClick={() => resolve.mutate({ id: r.id, action: 'resolve' })}>
                  Resolve
                </Button>
                <Button size="sm" variant="ghost" icon={<X className="size-4" />} onClick={() => resolve.mutate({ id: r.id, action: 'dismiss' })}>
                  Dismiss
                </Button>
              </div>
            ) : (
              r.resolution && <p className="text-xs text-muted">Resolution: {r.resolution}</p>
            )}
          </Card>
        ))}
      </div>
    </Panel>
  );
}
