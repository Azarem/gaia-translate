import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { api } from '@/lib/api.ts';
import { useToast } from '@/ui/toast.tsx';
import { Button, Card } from '@/ui/primitives.tsx';

/** Pending language invitations of the signed-in user. */
export function InviteBanner() {
  const { profile } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const invites = useQuery({ queryKey: ['invites', profile?.id], enabled: Boolean(profile), queryFn: () => api.myInvites(profile!.id) });
  const respond = useMutation({
    mutationFn: (v: { id: string; accept: boolean }) => api.respondInvite(v.id, v.accept),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['invites'] });
      void qc.invalidateQueries({ queryKey: ['languages'] });
    },
    onError: (e) => toast.error(e),
  });
  if (!invites.data?.length) return null;
  return (
    <div className="mb-6 space-y-2">
      {invites.data.map((inv) => (
        <Card key={inv.language_id} className="flex flex-wrap items-center gap-3 border-brand/40 bg-brand-soft p-3">
          <Mail className="size-5 text-brand" />
          <p className="min-w-0 flex-1 text-sm">
            You're invited to help with <strong>{inv.languages.name}</strong> ({inv.languages.games.slug}) as {inv.role}.
          </p>
          <Button size="sm" variant="primary" loading={respond.isPending} onClick={() => respond.mutate({ id: inv.language_id, accept: true })}>
            Accept
          </Button>
          <Button size="sm" variant="ghost" onClick={() => respond.mutate({ id: inv.language_id, accept: false })}>
            Decline
          </Button>
        </Card>
      ))}
    </div>
  );
}
