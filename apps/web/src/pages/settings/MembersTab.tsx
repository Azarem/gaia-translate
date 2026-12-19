import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Crown, UserMinus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { api } from '@/lib/api.ts';
import type { Role } from '@/lib/types.ts';
import { Avatar, Level } from '@/ui/people.tsx';
import { Badge, Button, Field, Input, Select, Spinner } from '@/ui/primitives.tsx';
import { useToast } from '@/ui/toast.tsx';
import { Panel, type TabProps } from './shared.tsx';

type Assignable = Exclude<Role, 'owner'>;

const ROLE_HELP: Record<Assignable, string> = {
  maintainer: 'Can select winners, hide content, manage glossary, members and publish.',
  contributor: 'Can add variants and vote (also allowed for everyone on public languages).',
  viewer: 'Can read only. Use for private languages.',
};

export function MembersTab({ language, perms }: TabProps) {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const members = useQuery({ queryKey: ['members', language.id], queryFn: () => api.members(language.id) });
  const [handle, setHandle] = useState('');
  const [role, setRole] = useState<Assignable>('contributor');
  const [transferTo, setTransferTo] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['members', language.id] });
  const onError = (e: unknown) => toast.error(e);

  const invite = useMutation({
    mutationFn: () => api.invite(language.id, handle.replace(/^@/, ''), role),
    onSuccess: async () => {
      setHandle('');
      toast.show('Invitation sent.', 'success');
      await refresh();
    },
    onError,
  });
  const setMemberRole = useMutation({
    mutationFn: (v: { user: string; role: Assignable }) => api.setMemberRole(language.id, v.user, v.role),
    onSuccess: refresh,
    onError,
  });
  const remove = useMutation({ mutationFn: (user: string) => api.removeMember(language.id, user), onSuccess: refresh, onError });
  const transfer = useMutation({
    mutationFn: () => api.transferOwnership(language.id, transferTo.replace(/^@/, '')),
    onSuccess: async () => {
      setTransferTo('');
      toast.show('Ownership transferred.', 'success');
      await qc.invalidateQueries({ queryKey: ['language'] });
      await refresh();
    },
    onError,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    invite.mutate();
  };

  return (
    <div className="space-y-4">
      <Panel title="Team" description="Owners and maintainers run the language. Anyone can contribute to a public one without being invited.">
        {members.isPending && <Spinner />}
        <ul className="divide-y divide-line">
          {members.data?.map((m) => {
            const self = m.user_id === profile?.id;
            return (
              <li key={m.user_id} className="flex flex-wrap items-center gap-3 py-2.5">
                <Avatar person={m} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{m.display_name}</span>
                    <Level xp={m.xp} />
                    {m.state === 'invited' && <Badge tone="warn">Invited</Badge>}
                  </div>
                  <div className="text-xs text-muted">
                    @{m.handle} · {m.variants} variants
                  </div>
                </div>
                {m.role === 'owner' ? (
                  <Badge tone="gold">
                    <Crown className="size-3" /> Owner
                  </Badge>
                ) : perms.isOwner || perms.role === null ? (
                  <Select aria-label={`Role of ${m.display_name}`} className="h-8 w-auto text-xs" value={m.role} onChange={(e) => setMemberRole.mutate({ user: m.user_id, role: e.target.value as Assignable })}>
                    <option value="maintainer">Maintainer</option>
                    <option value="contributor">Contributor</option>
                    <option value="viewer">Viewer</option>
                  </Select>
                ) : (
                  <Badge>{m.role}</Badge>
                )}
                {m.role !== 'owner' && (perms.canManage || self) && (
                  <Button size="sm" variant="ghost" icon={<UserMinus className="size-4" />} onClick={() => confirm(self ? 'Leave this language?' : `Remove ${m.display_name}?`) && remove.mutate(m.user_id)}>
                    {self ? 'Leave' : 'Remove'}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </Panel>

      {perms.canManage && (
        <Panel title="Invite someone" description="They get a notification and can accept from the home page.">
          <form onSubmit={submit} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
              <Field label="Handle" htmlFor="inv-handle">
                <Input id="inv-handle" value={handle} placeholder="@handle" required onChange={(e) => setHandle(e.target.value.toLowerCase())} />
              </Field>
              <Field label="Role" htmlFor="inv-role">
                <Select id="inv-role" value={role} onChange={(e) => setRole(e.target.value as Assignable)}>
                  <option value="contributor">Contributor</option>
                  {(perms.isOwner || perms.role === null) && <option value="maintainer">Maintainer</option>}
                  <option value="viewer">Viewer</option>
                </Select>
              </Field>
            </div>
            <p className="text-xs text-muted">{ROLE_HELP[role]}</p>
            <Button type="submit" variant="primary" loading={invite.isPending}>
              Send invitation
            </Button>
          </form>
        </Panel>
      )}

      {perms.isOwner && (
        <Panel title="Transfer ownership" description="The new owner must have an account. You become a maintainer.">
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (confirm(`Transfer ownership to @${transferTo.replace(/^@/, '')}?`)) transfer.mutate();
            }}
          >
            <div className="min-w-48 flex-1">
              <Field label="New owner handle" htmlFor="tr-handle">
                <Input id="tr-handle" value={transferTo} placeholder="@handle" required onChange={(e) => setTransferTo(e.target.value.toLowerCase())} />
              </Field>
            </div>
            <Button type="submit" variant="danger" loading={transfer.isPending}>
              Transfer
            </Button>
          </form>
        </Panel>
      )}
    </div>
  );
}
