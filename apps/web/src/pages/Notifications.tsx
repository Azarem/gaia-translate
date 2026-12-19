import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { BellOff, CheckCheck } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { api } from '@/lib/api.ts';
import { describeNotification } from '@/lib/describe.ts';
import { timeAgo } from '@/lib/format.ts';
import { Button, Card, EmptyState, Spinner } from '@/ui/primitives.tsx';

export default function Notifications() {
  const { profile, status, openSignIn, refreshProfile } = useAuth();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['notifications', profile?.id], enabled: Boolean(profile), queryFn: () => api.notifications() });
  const markRead = useMutation({
    mutationFn: (ids?: number[]) => api.markRead(ids),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['notifications'] });
      await refreshProfile();
    },
  });

  // Opening the page counts as reading what is visible, a moment later so the user still sees what was new.
  const unread = list.data?.filter((n) => !n.read).map((n) => n.id) ?? [];
  useEffect(() => {
    if (unread.length === 0) return;
    const t = setTimeout(() => markRead.mutate(unread), 4000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread.join(',')]);

  if (status === 'out') {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-xl font-semibold">Sign in to see your notifications</h1>
        <Button className="mt-4" variant="primary" onClick={() => openSignIn()}>
          Sign in
        </Button>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:py-10">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Notifications</h1>
        {unread.length > 0 && (
          <Button size="sm" variant="ghost" icon={<CheckCheck className="size-4" />} onClick={() => markRead.mutate(undefined)}>
            Mark all read
          </Button>
        )}
      </div>
      {list.isPending && (
        <div className="flex justify-center py-12">
          <Spinner className="size-7" />
        </div>
      )}
      {list.data?.length === 0 && <EmptyState icon={<BellOff className="size-8" />} title="Nothing yet">Replies, selections and invitations will show up here.</EmptyState>}
      <ul className="space-y-2">
        {list.data?.map((n) => {
          const d = describeNotification(n);
          const body = (
            <Card className={clsx('flex items-start gap-3 p-3.5', !n.read && 'border-brand/40 bg-brand-soft/50')}>
              <span className={clsx('mt-1.5 size-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-brand')} aria-label={n.read ? undefined : 'Unread'} />
              <div className="min-w-0 flex-1">
                <p className="text-sm">{d.text}</p>
                <p className="mt-0.5 text-xs text-muted">{timeAgo(n.created_at)}</p>
              </div>
            </Card>
          );
          return (
            <li key={n.id}>
              {d.href ? (
                d.href.startsWith('http') ? (
                  <a href={d.href} target="_blank" rel="noreferrer">
                    {body}
                  </a>
                ) : (
                  <Link to={d.href}>{body}</Link>
                )
              ) : (
                body
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
