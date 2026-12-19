import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { api } from '@/lib/api.ts';
import { DISCORD_EVENTS } from '@/pages/settings/IntegrationsTab.tsx';
import { Badge, Button, Card, EmptyState, Field, Input, Select, Spinner } from '@/ui/primitives.tsx';
import { useToast } from '@/ui/toast.tsx';

function Overview() {
  const q = useQuery({ queryKey: ['admin', 'overview'], queryFn: api.adminOverview, refetchInterval: 30_000 });
  if (!q.data) return <Spinner />;
  const o = q.data;
  const items: [string, number, boolean?][] = [
    ['Users', o.users],
    ['Banned', o.banned],
    ['Languages', o.languages],
    ['Variants', o.variants],
    ['Open reports', o.open_reports, o.open_reports > 0],
    ['Publishes awaiting approval', o.pending_publish, o.pending_publish > 0],
    ['Failed publishes', o.failed_publish, o.failed_publish > 0],
    ['Discord queue', o.outbox_pending],
    ['Discord dead letters', o.outbox_dead, o.outbox_dead > 0],
  ];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {items.map(([label, value, warn]) => (
        <Card key={label} className={warn ? 'border-warn/50 p-3.5' : 'p-3.5'}>
          <div className="text-xs text-muted">{label}</div>
          <div className="text-2xl font-semibold tabular-nums">{value.toLocaleString()}</div>
        </Card>
      ))}
    </div>
  );
}

function Users() {
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const users = useQuery({ queryKey: ['admin', 'users', search], queryFn: () => api.adminUsers(search) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin'] });
  const ban = useMutation({ mutationFn: (v: { id: string; banned: boolean }) => api.adminBan(v.id, v.banned), onSuccess: refresh, onError: (e) => toast.error(e) });
  const role = useMutation({ mutationFn: (v: { id: string; role: 'user' | 'admin' }) => api.adminSetRole(v.id, v.role), onSuccess: refresh, onError: (e) => toast.error(e) });
  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-semibold">Users</h2>
        <Input aria-label="Search users" className="max-w-56" placeholder="Search handle or name" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <ul className="divide-y divide-line">
        {users.data?.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
            <Link to={`/u/${u.handle}`} className="min-w-0 flex-1 truncate hover:underline">
              <span className="font-medium">{u.display_name}</span> <span className="text-muted">@{u.handle}</span>
            </Link>
            <span className="text-xs text-muted">{u.xp} XP</span>
            {u.banned && <Badge tone="bad">Banned</Badge>}
            <Select aria-label={`Role of ${u.handle}`} className="h-8 w-auto text-xs" value={u.role} onChange={(e) => role.mutate({ id: u.id, role: e.target.value as 'user' | 'admin' })}>
              <option value="user">User</option>
              <option value="admin">Admin</option>
            </Select>
            <Button size="sm" variant={u.banned ? 'secondary' : 'danger'} icon={u.banned ? <ShieldCheck className="size-4" /> : <Ban className="size-4" />} onClick={() => ban.mutate({ id: u.id, banned: !u.banned })}>
              {u.banned ? 'Unban' : 'Ban'}
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function GlobalDiscord() {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ['admin', 'integrations'], queryFn: api.allIntegrations });
  const [scope, setScope] = useState<'global' | 'game' | 'moderation'>('global');
  const [game, setGame] = useState('robotrek');
  const [webhook, setWebhook] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api.setIntegration({
        scope,
        game: scope === 'game' ? game : null,
        webhook,
        events: scope === 'moderation' ? ['report_created'] : DISCORD_EVENTS.filter((e) => ['milestone', 'language_public', 'publish_merged'].includes(e.id)).map((e) => e.id),
        label: scope,
      }),
    onSuccess: async () => {
      setWebhook('');
      toast.show('Saved.', 'success');
      await qc.invalidateQueries({ queryKey: ['admin', 'integrations'] });
    },
    onError: (e) => toast.error(e),
  });
  const test = useMutation({ mutationFn: (id: string) => api.testIntegration(id), onSuccess: () => toast.show('Test queued.', 'success'), onError: (e) => toast.error(e) });
  return (
    <Card className="p-4">
      <h2 className="mb-1 font-semibold">Server-wide Discord channels</h2>
      <p className="mb-3 text-sm text-muted">The global feed shows milestones and published languages; the moderation channel receives new reports. Per-language channels are configured by language teams.</p>
      <ul className="mb-4 space-y-2">
        {list.data?.map((i) => (
          <li key={i.id} className="flex items-center gap-2 text-sm">
            <Badge>{i.scope}</Badge>
            <span className="flex-1 truncate">{i.label}</span>
            {i.last_error && <Badge tone="bad">{i.last_error}</Badge>}
            <Button size="sm" onClick={() => test.mutate(i.id)}>
              Test
            </Button>
          </li>
        ))}
        {list.data?.length === 0 && <EmptyState title="No server-wide channels yet" />}
      </ul>
      <form
        className="grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Channel" htmlFor="ad-scope">
          <Select id="ad-scope" value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
            <option value="global">Global feed</option>
            <option value="game">Game feed</option>
            <option value="moderation">Moderation</option>
          </Select>
        </Field>
        <Field label="Webhook URL" htmlFor="ad-hook">
          <Input id="ad-hook" type="url" required value={webhook} autoComplete="off" onChange={(e) => setWebhook(e.target.value)} placeholder="https://discord.com/api/webhooks/…" />
        </Field>
        <Button type="submit" variant="primary" loading={save.isPending}>
          Save
        </Button>
        {scope === 'game' && (
          <Field label="Game slug" htmlFor="ad-game">
            <Input id="ad-game" value={game} onChange={(e) => setGame(e.target.value)} />
          </Field>
        )}
      </form>
    </Card>
  );
}

export default function Admin() {
  const { profile, status } = useAuth();
  if (status === 'loading') return <Spinner className="mx-auto my-24 size-8" />;
  if (profile?.role !== 'admin') return <EmptyState title="Admins only">This page is for site administrators.</EmptyState>;
  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-6 sm:py-10">
      <h1 className="text-2xl font-bold tracking-tight">Administration</h1>
      <Overview />
      <GlobalDiscord />
      <Users />
    </div>
  );
}
