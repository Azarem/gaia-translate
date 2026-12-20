import * as Dropdown from '@radix-ui/react-dropdown-menu';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Check, ChevronDown, ChevronUp, EyeOff, History, Lock, LockOpen, MoreHorizontal, Pencil, Trash2, Wand2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { rating10, wilson } from '@gaia-translate/shared';
import { useAuth } from '@/auth/AuthProvider.tsx';
import { api } from '@/lib/api.ts';
import { isConflict } from '@/lib/errors.ts';
import { timeAgo } from '@/lib/format.ts';
import type { StringDetail, VariantDto } from '@/lib/types.ts';
import { gameFont } from '@/fonts/index.ts';
import { GameBox } from '@/ui/GameText.tsx';
import { PersonLink } from '@/ui/people.tsx';
import { Badge, Button, Card, Dialog, EmptyState, Select, Spinner } from '@/ui/primitives.tsx';
import { useToast } from '@/ui/toast.tsx';
import { useWorkspace } from './context.tsx';
import { useDetailCache, useStringDetail } from './detail.ts';
import { ReportButton } from './Report.tsx';
import { VariantEditor } from './VariantEditor.tsx';

type Sort = 'best' | 'new';

function applyVote(v: VariantDto, value: -1 | 0 | 1): VariantDto {
  const prev = v.my_vote ?? 0;
  let up = v.up - (prev === 1 ? 1 : 0) + (value === 1 ? 1 : 0);
  let down = v.down - (prev === -1 ? 1 : 0) + (value === -1 ? 1 : 0);
  up = Math.max(0, up);
  down = Math.max(0, down);
  return { ...v, up, down, wilson: wilson(up, down), my_vote: value === 0 ? null : value };
}

function History_({ variantId, open, onClose }: { variantId: string; open: boolean; onClose: () => void }) {
  const rows = useQuery({ queryKey: ['history', variantId], enabled: open, queryFn: () => api.history(variantId) });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title="Edit history" wide>
      {!rows.data ? (
        <Spinner />
      ) : (
        <ol className="space-y-3">
          {rows.data.map((r) => (
            <li key={r.revision} className="rounded-lg bg-surface-2 p-3">
              <div className="mb-1 text-xs text-muted">
                Revision {r.revision} · {timeAgo(r.created_at)}
              </div>
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">{r.text}</pre>
              {r.note && <p className="mt-1 text-xs text-muted">Note: {r.note}</p>}
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  );
}

function VariantCard({
  v,
  keyName,
  selected,
  locked,
  stateVersion,
  onEdit,
}: {
  v: VariantDto;
  keyName: string;
  selected: boolean;
  locked: boolean;
  stateVersion: number | undefined;
  onEdit: () => void;
}) {
  const { catalog, language, perms, patchRow } = useWorkspace();
  const { profile, openSignIn } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const { patch, invalidate } = useDetailCache(keyName);
  const [view, setView] = useState<'preview' | 'text'>('text');
  const [history, setHistory] = useState(false);
  const mine = Boolean(profile && v.author_id === profile.id);
  const hidden = v.status === 'hidden';

  const vote = useMutation({
    mutationFn: (value: -1 | 0 | 1) => api.vote(v.id, value),
    onMutate: (value) => {
      const before = qc.getQueryData<StringDetail>(['detail', language.id, keyName, profile?.id ?? null]);
      patch((d) => ({ ...d, variants: d.variants.map((x) => (x.id === v.id ? applyVote(x, value) : x)) }));
      return { before };
    },
    onSuccess: (res) => {
      patch((d) => ({ ...d, variants: d.variants.map((x) => (x.id === v.id ? { ...x, up: res.up, down: res.down, wilson: res.wilson, my_vote: res.my_vote } : x)) }));
      void qc.invalidateQueries({ queryKey: ['overview', language.id] });
    },
    onError: (e, _v, ctx) => {
      if (ctx?.before) qc.setQueryData(['detail', language.id, keyName, profile?.id ?? null], ctx.before);
      toast.error(e);
    },
  });

  const select = useMutation({
    mutationFn: (a: { variant: string | null; mode: 'manual' | 'locked' }) => api.select(language.id, keyName, a.variant, a.mode, stateVersion),
    onSuccess: async (res) => {
      patchRow(keyName, { s: res.selected_variant_id, m: res.mode as 'auto' | 'manual' | 'locked', v: res.version });
      await invalidate();
    },
    onError: async (e) => {
      toast.error(e);
      if (isConflict(e)) await invalidate();
    },
  });
  const hide = useMutation({
    mutationFn: () => api.hideVariant(v.id, !hidden),
    onSuccess: async () => {
      await invalidate();
      await qc.invalidateQueries({ queryKey: ['overview', language.id] });
    },
    onError: (e) => toast.error(e),
  });
  const remove = useMutation({
    mutationFn: () => api.deleteVariant(v.id),
    onSuccess: async () => {
      await invalidate();
      await qc.invalidateQueries({ queryKey: ['overview', language.id] });
      patchRow(keyName, { mine: false });
      toast.show('Variant deleted.', 'success');
    },
    onError: (e) => toast.error(e),
  });

  const cast = (value: -1 | 1) => {
    if (!perms.signedIn) return openSignIn('Sign in to vote');
    if (mine) return toast.show("You can't vote for your own variant.");
    vote.mutate(v.my_vote === value ? 0 : value);
  };
  const net = v.up - v.down;

  return (
    <Card className={clsx('relative p-3', selected && 'border-good/60 ring-1 ring-good/40', hidden && 'opacity-70')}>
      {!mine && v.text && (
        <div className="absolute right-2 top-2">
          <ReportButton type="variant" target={v.id} />
        </div>
      )}
      <div className="flex gap-3">
        <div className="flex shrink-0 flex-col items-center gap-0.5" role="group" aria-label="Vote">
          <button
            onClick={() => cast(1)}
            aria-pressed={v.my_vote === 1}
            aria-label="Upvote"
            disabled={!perms.canVote && perms.signedIn}
            className={clsx('grid size-9 place-items-center rounded-lg transition-colors', v.my_vote === 1 ? 'bg-good text-white' : 'text-muted hover:bg-good-soft hover:text-good')}
          >
            <ChevronUp className="size-5" />
          </button>
          <span className={clsx('text-sm font-semibold tabular-nums', net > 0 && 'text-good', net < 0 && 'text-bad')} title={`${v.up} up, ${v.down} down · rating ${rating10(v.up, v.down)}/10`}>
            {net}
          </span>
          <button
            onClick={() => cast(-1)}
            aria-pressed={v.my_vote === -1}
            aria-label="Downvote"
            disabled={!perms.canVote && perms.signedIn}
            className={clsx('grid size-9 place-items-center rounded-lg transition-colors', v.my_vote === -1 ? 'bg-bad text-white' : 'text-muted hover:bg-bad-soft hover:text-bad')}
          >
            <ChevronDown className="size-5" />
          </button>
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <div className={clsx('flex flex-wrap items-center gap-1.5', !mine && v.text && 'pr-8')}>
            {selected && (
              <Badge tone={locked ? 'brand' : 'good'}>
                {locked ? <Lock className="size-3" /> : <Check className="size-3" />} {locked ? 'Locked' : 'Selected'}
              </Badge>
            )}
            {hidden && (
              <Badge tone="warn">
                <EyeOff className="size-3" /> Hidden
              </Badge>
            )}
            {mine && <Badge tone="brand">Yours</Badge>}
            {v.origin === 'imported' && <Badge>Imported</Badge>}
          </div>
          {v.text ? (
            <>
              <div className="flex rounded-lg border border-line p-0.5 text-xs" role="group" aria-label="Variant display">
                <button
                  type="button"
                  aria-pressed={view === 'preview'}
                  onClick={() => setView('preview')}
                  className={clsx('flex-1 rounded-md px-2 py-1', view === 'preview' ? 'bg-brand text-brand-fg' : 'text-muted hover:bg-surface-2')}
                >
                  Preview
                </button>
                <button
                  type="button"
                  aria-pressed={view === 'text'}
                  onClick={() => setView('text')}
                  className={clsx('flex-1 rounded-md px-2 py-1', view === 'text' ? 'bg-brand text-brand-fg' : 'text-muted hover:bg-surface-2')}
                >
                  Text
                </button>
              </div>
              {view === 'preview' ? (
                <GameBox raw={v.text} settings={catalog.index.settings} table={catalog.table} font={gameFont(catalog.index.game, language.locale, catalog.byKey.get(keyName)?.type)} />
              ) : (
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface-2 p-2.5 font-mono text-xs leading-relaxed">{v.text}</pre>
              )}
            </>
          ) : (
            <div className="rounded-lg bg-surface-2 p-2.5 text-sm italic text-muted">Hidden</div>
          )}
          {v.note && <p className="text-xs text-muted">“{v.note}”</p>}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <PersonLink person={v.author} credit={v.credit} />
            <span>
              {timeAgo(v.created_at)}
              {v.edited_at && ' · edited'}
              {v.revision > 1 && (
                <button className="ml-1 inline-flex items-center gap-0.5 underline" onClick={() => setHistory(true)}>
                  <History className="size-3" /> r{v.revision}
                </button>
              )}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {mine && (
              <>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onEdit} icon={<Pencil className="size-3.5" />}>
                  Edit
                </Button>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-bad" loading={remove.isPending} onClick={() => confirm('Delete your variant? This also removes its votes.') && remove.mutate()} icon={<Trash2 className="size-3.5" />}>
                  Delete
                </Button>
              </>
            )}
            {perms.canManage && (
              <Dropdown.Root>
                <Dropdown.Trigger className="ml-auto grid size-7 place-items-center rounded-lg text-muted hover:bg-surface-2" aria-label="Maintainer actions">
                  <MoreHorizontal className="size-4" />
                </Dropdown.Trigger>
                <Dropdown.Portal>
                  <Dropdown.Content align="end" className="gt-pop z-50 w-56 rounded-xl border border-line bg-surface p-1 shadow-xl">
                    {!hidden && !selected && (
                      <MenuItem icon={<Wand2 className="size-4" />} onSelect={() => select.mutate({ variant: v.id, mode: 'manual' })}>
                        Select as winner
                      </MenuItem>
                    )}
                    {!hidden && (!selected || !locked) && (
                      <MenuItem icon={<Lock className="size-4" />} onSelect={() => select.mutate({ variant: v.id, mode: 'locked' })}>
                        Select and lock
                      </MenuItem>
                    )}
                    {selected && (
                      <MenuItem icon={<LockOpen className="size-4" />} onSelect={() => select.mutate({ variant: null, mode: 'manual' })}>
                        Back to automatic
                      </MenuItem>
                    )}
                    <MenuItem icon={<EyeOff className="size-4" />} onSelect={() => hide.mutate()}>
                      {hidden ? 'Unhide' : 'Hide variant'}
                    </MenuItem>
                  </Dropdown.Content>
                </Dropdown.Portal>
              </Dropdown.Root>
            )}
          </div>
        </div>
      </div>
      <History_ variantId={v.id} open={history} onClose={() => setHistory(false)} />
    </Card>
  );
}

function MenuItem({ icon, children, onSelect }: { icon: React.ReactNode; children: React.ReactNode; onSelect: () => void }) {
  return (
    <Dropdown.Item onSelect={onSelect} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-2">
      {icon} {children}
    </Dropdown.Item>
  );
}

export function VariantsPanel({ keyName }: { keyName: string }) {
  const { catalog, perms, language } = useWorkspace();
  const { profile, openSignIn } = useAuth();
  const detail = useStringDetail(keyName);
  const [sort, setSort] = useState<Sort>('best');
  const [editing, setEditing] = useState(false);
  const s = catalog.byKey.get(keyName);

  const variants = useMemo(() => {
    const list = (detail.data?.variants ?? []).filter((v) => v.status !== 'deleted');
    return list.sort((a, b) => {
      if (sort === 'new') return a.created_at < b.created_at ? 1 : -1;
      if (b.wilson !== a.wilson) return b.wilson - a.wilson;
      if (b.up - b.down !== a.up - a.down) return b.up - b.down - (a.up - a.down);
      return a.created_at < b.created_at ? -1 : 1;
    });
  }, [detail.data, sort]);

  if (!s) return null;
  const mine = profile ? variants.find((v) => v.author_id === profile.id) : undefined;
  const state = detail.data?.state;
  const locked = state?.mode === 'locked';

  return (
    <div className="space-y-3 p-3 sm:p-4">
      <section aria-label="Your variant">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{mine ? 'Your variant' : 'Add your variant'}</h3>
        {!perms.signedIn ? (
          <Card className="space-y-3 p-4 text-center">
            <p className="text-sm text-muted">Sign in to add your own wording and vote on others.</p>
            <Button variant="primary" onClick={() => openSignIn('Sign in to add a variant')}>
              Sign in
            </Button>
          </Card>
        ) : !perms.canContribute ? (
          <Card className="p-4 text-sm text-muted">
            {perms.frozen ? 'This language is frozen: you can still vote, but no new variants are accepted.' : "You can't add variants to this language."}
          </Card>
        ) : mine && !editing ? null : (
          <Card className="p-3">
            <VariantEditor key={`${keyName}-${mine?.id ?? 'new'}-${mine?.revision ?? 0}`} s={s} mine={mine} onDone={mine ? () => setEditing(false) : undefined} />
          </Card>
        )}
      </section>

      <section aria-label="Community variants" className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Variants ({variants.length})</h3>
          <Select aria-label="Sort variants" className="h-8 w-auto text-xs" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="best">Top rated</option>
            <option value="new">Newest</option>
          </Select>
        </div>
        {detail.isPending && (
          <div className="flex justify-center py-8">
            <Spinner />
          </div>
        )}
        {detail.isError && <EmptyState title="Couldn't load variants">Please try again.</EmptyState>}
        {detail.data && variants.length === 0 && (
          <EmptyState title="No variants yet">{perms.canContribute ? `Be the first to translate this for ${language.name}.` : 'Nobody has proposed a translation yet.'}</EmptyState>
        )}
        {variants.map((v) => (
          <VariantCard
            key={v.id}
            v={v}
            keyName={keyName}
            selected={v.id === state?.selected_variant_id}
            locked={Boolean(locked)}
            stateVersion={state?.version}
            onEdit={() => setEditing(true)}
          />
        ))}
        {perms.canManage && state?.selected_variant_id == null && locked && (
          <p className="text-xs text-muted">This string is locked to the original text.</p>
        )}
      </section>
    </div>
  );
}
