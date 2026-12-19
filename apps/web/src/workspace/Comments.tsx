import { useMutation } from '@tanstack/react-query';
import { CornerDownRight, MessageSquare, Pencil, Trash2 } from 'lucide-react';
import { useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { api } from '@/lib/api.ts';
import { timeAgo } from '@/lib/format.ts';
import type { CommentDto } from '@/lib/types.ts';
import { PersonLink } from '@/ui/people.tsx';
import { Button, Card, IconButton, Textarea } from '@/ui/primitives.tsx';
import { useToast } from '@/ui/toast.tsx';
import { useWorkspace } from './context.tsx';
import { useDetailCache, useStringDetail } from './detail.ts';
import { ReportButton } from './Report.tsx';

function Composer({ keyName, parent, variant, onDone, autoFocus }: { keyName: string; parent: string | null; variant: string | null; onDone?: () => void; autoFocus?: boolean }) {
  const { language } = useWorkspace();
  const { invalidate } = useDetailCache(keyName);
  const toast = useToast();
  const { status, openSignIn } = useAuth();
  const [body, setBody] = useState('');
  const add = useMutation({
    mutationFn: () => api.addComment(language.id, keyName, body.trim(), variant, parent),
    onSuccess: async () => {
      setBody('');
      await invalidate();
      onDone?.();
    },
    onError: (e) => toast.error(e),
  });
  const submit = (e: FormEvent | KeyboardEvent<HTMLTextAreaElement>) => {
    e.preventDefault();
    if (status !== 'in') return openSignIn('Sign in to comment');
    if (body.trim()) add.mutate();
  };
  return (
    <form onSubmit={submit} className="space-y-2">
      <Textarea
        value={body}
        autoFocus={autoFocus}
        rows={parent ? 2 : 3}
        maxLength={2000}
        aria-label={parent ? 'Reply' : 'Add a comment'}
        placeholder={parent ? 'Write a reply…' : 'Ask a question or explain a choice…'}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') submit(e);
        }}
      />
      <div className="flex justify-end gap-2">
        {onDone && (
          <Button size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        )}
        <Button size="sm" type="submit" variant="primary" loading={add.isPending} disabled={!body.trim()}>
          {parent ? 'Reply' : 'Comment'}
        </Button>
      </div>
    </form>
  );
}

function CommentItem({ c, keyName, replies, depth }: { c: CommentDto; keyName: string; replies: CommentDto[]; depth: number }) {
  const { profile } = useAuth();
  const { perms } = useWorkspace();
  const { invalidate } = useDetailCache(keyName);
  const toast = useToast();
  const [replying, setReplying] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(c.body ?? '');
  const mine = Boolean(profile && c.author_id === profile.id);
  const removed = c.status !== 'active';

  const edit = useMutation({
    mutationFn: () => api.editComment(c.id, draft.trim()),
    onSuccess: async () => {
      setEditing(false);
      await invalidate();
    },
    onError: (e) => toast.error(e),
  });
  const del = useMutation({
    mutationFn: () => api.deleteComment(c.id),
    onSuccess: () => invalidate(),
    onError: (e) => toast.error(e),
  });

  return (
    <li className="space-y-2">
      <div className="rounded-lg bg-surface-2 p-2.5">
        <div className="mb-1 flex items-center justify-between gap-2 text-xs text-muted">
          <PersonLink person={c.author} showLevel={false} />
          <span>
            {timeAgo(c.created_at)}
            {c.edited_at && ' · edited'}
          </span>
        </div>
        {removed ? (
          <p className="text-sm italic text-muted">{c.status === 'hidden' ? 'Hidden by a maintainer.' : 'Deleted.'}</p>
        ) : editing ? (
          <div className="space-y-2">
            <Textarea value={draft} rows={3} maxLength={2000} onChange={(e) => setDraft(e.target.value)} aria-label="Edit comment" />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button size="sm" variant="primary" loading={edit.isPending} disabled={!draft.trim()} onClick={() => edit.mutate()}>
                Save
              </Button>
            </div>
          </div>
        ) : (
          <p className="whitespace-pre-wrap break-words text-sm">{c.body}</p>
        )}
        {!removed && !editing && (
          <div className="mt-1 flex items-center gap-1 text-muted">
            {depth === 0 && perms.signedIn && (
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setReplying((r) => !r)}>
                <CornerDownRight className="size-3.5" /> Reply
              </Button>
            )}
            {mine && (
              <IconButton label="Edit comment" className="size-7" onClick={() => setEditing(true)}>
                <Pencil className="size-3.5" />
              </IconButton>
            )}
            {(mine || perms.canManage) && (
              <IconButton label="Delete comment" className="size-7" onClick={() => del.mutate()}>
                <Trash2 className="size-3.5" />
              </IconButton>
            )}
            {!mine && <ReportButton type="comment" target={c.id} />}
          </div>
        )}
      </div>
      {(replies.length > 0 || replying) && (
        <ul className="ml-4 space-y-2 border-l border-line pl-3">
          {replies.map((r) => (
            <CommentItem key={r.id} c={r} keyName={keyName} replies={[]} depth={1} />
          ))}
          {replying && (
            <li>
              <Composer keyName={keyName} parent={c.id} variant={c.variant_id} autoFocus onDone={() => setReplying(false)} />
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

/** String-level discussion (comments may also point at one variant). */
export function Comments({ keyName }: { keyName: string }) {
  const detail = useStringDetail(keyName);
  const comments = detail.data?.comments ?? [];
  const { roots, children } = useMemo(() => {
    const kids = new Map<string, CommentDto[]>();
    const top: CommentDto[] = [];
    for (const c of comments) {
      if (c.parent_id) kids.set(c.parent_id, [...(kids.get(c.parent_id) ?? []), c]);
      else top.push(c);
    }
    return { roots: top, children: kids };
  }, [comments]);

  return (
    <Card className="p-3.5">
      <h3 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
        <MessageSquare className="size-3.5" /> Discussion {comments.length > 0 && <span>({comments.length})</span>}
      </h3>
      {roots.length > 0 && (
        <ul className="mb-4 space-y-3">
          {roots.map((c) => (
            <CommentItem key={c.id} c={c} keyName={keyName} replies={children.get(c.id) ?? []} depth={0} />
          ))}
        </ul>
      )}
      <Composer keyName={keyName} parent={null} variant={null} />
    </Card>
  );
}
