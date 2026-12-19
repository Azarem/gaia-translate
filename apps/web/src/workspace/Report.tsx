import { useMutation } from '@tanstack/react-query';
import { Flag } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/lib/api.ts';
import { Button, Dialog, Field, IconButton, Textarea } from '@/ui/primitives.tsx';
import { useToast } from '@/ui/toast.tsx';
import { useRequireAuth } from '@/auth/AuthProvider.tsx';

export function ReportButton({ type, target }: { type: 'variant' | 'comment'; target: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const toast = useToast();
  const requireAuth = useRequireAuth();
  const send = useMutation({
    mutationFn: () => api.report(type, target, reason.trim()),
    onSuccess: () => {
      toast.show('Thanks, the maintainers will take a look.', 'success');
      setOpen(false);
      setReason('');
    },
    onError: (e) => toast.error(e),
  });
  return (
    <>
      <IconButton label={`Report ${type}`} className="size-7" onClick={requireAuth('Sign in to report content', () => setOpen(true))}>
        <Flag className="size-3.5" />
      </IconButton>
      <Dialog open={open} onOpenChange={setOpen} title={`Report ${type}`} description="Tell the maintainers what is wrong. Reports are private.">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            send.mutate();
          }}
        >
          <Field label="Reason" htmlFor="report-reason">
            <Textarea id="report-reason" required minLength={3} maxLength={500} rows={4} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Spam, offensive, wrong language, breaks the game…" />
          </Field>
          <Button type="submit" variant="primary" className="w-full" loading={send.isPending}>
            Send report
          </Button>
        </form>
      </Dialog>
    </>
  );
}
