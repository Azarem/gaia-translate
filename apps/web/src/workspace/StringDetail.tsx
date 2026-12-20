import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight, Copy, Lock, Sparkles } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { api } from '@/lib/api.ts';
import { STATUS_LABEL, statusOf } from '@/lib/format.ts';
import { gameFont } from '@/fonts/index.ts';
import { GameBox, RawText } from '@/ui/GameText.tsx';
import { PersonLink } from '@/ui/people.tsx';
import { Badge, Card, IconButton, Spinner } from '@/ui/primitives.tsx';
import { useToast } from '@/ui/toast.tsx';
import { Comments } from './Comments.tsx';
import { useWorkspace } from './context.tsx';
import { useStringDetail } from './detail.ts';
import { PeersOnString } from './PresenceBar.tsx';
import { useNeighbours } from './StringList.tsx';

function RefCard({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <Card className="p-3.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
        {action}
      </div>
      {children}
    </Card>
  );
}

function CopyRaw({ raw }: { raw: string }) {
  const toast = useToast();
  return (
    <IconButton
      label="Copy raw text"
      className="size-7"
      onClick={() => {
        void navigator.clipboard.writeText(raw).then(() => toast.show('Copied raw text', 'success'));
      }}
    >
      <Copy className="size-3.5" />
    </IconButton>
  );
}

function Memory({ languageId, keyName }: { languageId: string; keyName: string }) {
  const [open, setOpen] = useState(false);
  const { catalog } = useWorkspace();
  const q = useQuery({ queryKey: ['memory', languageId, keyName], enabled: open, queryFn: () => api.memory(languageId, keyName), staleTime: 5 * 60_000 });
  return (
    <Card className="p-3.5">
      <button className="flex w-full items-center justify-between text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
          <Sparkles className="size-3.5" /> Similar strings
        </h3>
        <ChevronRight className={clsx('size-4 text-muted transition-transform', open && 'rotate-90')} />
      </button>
      {open && (
        <div className="mt-3 space-y-2">
          {q.isPending && <Spinner />}
          {q.data?.length === 0 && <p className="text-sm text-muted">No similar strings were translated yet.</p>}
          {q.data?.map((h) => (
            <div key={h.key} className="rounded-lg bg-surface-2 p-2 text-sm">
              <div className="mb-1 flex items-center justify-between text-[11px] text-muted">
                <span className="font-mono">{h.key}</span>
                <span>{Math.round(h.score * 100)}% match</span>
              </div>
              <div className="text-muted">{catalog.byKey.get(h.key) ? <RawText raw={catalog.byKey.get(h.key)!.us} table={catalog.table} /> : h.source}</div>
              <div className="mt-1 font-medium"><RawText raw={h.text} table={catalog.table} /></div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export function StringDetail({ keyName }: { keyName: string }) {
  const { catalog, overview, language, game } = useWorkspace();
  const s = catalog.byKey.get(keyName);
  const detail = useStringDetail(keyName);
  const { prev, next, index, total } = useNeighbours(keyName);
  const { search } = useLocation();
  const fallback = useQuery({
    queryKey: ['fallback', language.fallback_language_id],
    enabled: Boolean(language.fallback_language_id),
    queryFn: () => api.exportLanguage(language.fallback_language_id!),
    staleTime: 10 * 60_000,
  });

  if (!s) {
    return <p className="p-8 text-center text-muted">Unknown string “{keyName}”.</p>;
  }
  const status = statusOf(overview.get(keyName));
  const selected = detail.data?.variants.find((v) => v.id === detail.data?.state?.selected_variant_id);
  const fallbackText = fallback.data?.strings.find((x) => x.key === keyName)?.text;
  const to = (key: string) => ({ pathname: `/g/${game}/${language.code}/s/${key}`, search });

  return (
    <div className="space-y-3 p-3 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="font-mono text-lg font-semibold">{s.key}</h2>
        <Badge tone={status === 'selected' ? 'good' : status === 'locked' ? 'brand' : status === 'proposed' ? 'warn' : 'neutral'}>
          {status === 'locked' && <Lock className="size-3" />}
          {STATUS_LABEL[status]}
        </Badge>
        <span className="text-sm text-muted">
          {s.scene} · {s.chapter} · {s.kind}
          {s.actor ? ` · ${s.actor}` : ''}
        </span>
        <div className="ml-auto flex items-center gap-1 text-sm text-muted">
          {index >= 0 && (
            <span>
              {index + 1} / {total}
            </span>
          )}
          <Link to={prev ? to(prev) : '#'} aria-disabled={!prev} aria-label="Previous string" className={clsx('grid size-9 place-items-center rounded-lg hover:bg-surface-2', !prev && 'pointer-events-none opacity-40')}>
            <ChevronLeft className="size-5" />
          </Link>
          <Link to={next ? to(next) : '#'} aria-disabled={!next} aria-label="Next string" className={clsx('grid size-9 place-items-center rounded-lg hover:bg-surface-2', !next && 'pointer-events-none opacity-40')}>
            <ChevronRight className="size-5" />
          </Link>
        </div>
      </div>

      <PeersOnString keyName={keyName} />

      <RefCard title="Original (US)" action={<CopyRaw raw={s.us} />}>
        <div className="mb-3 rounded-lg bg-surface-2 p-2.5">
          <RawText raw={s.us} table={catalog.table} />
        </div>
        <GameBox raw={s.us} settings={catalog.index.settings} table={catalog.table} font={gameFont(catalog.index.game, 'en', s.type)} speaker={s.actor || undefined} />
      </RefCard>

      <RefCard title={`Selected for ${language.name}`}>
        {detail.isPending ? (
          <Spinner />
        ) : selected && selected.text ? (
          <>
            <div className="mb-3 rounded-lg bg-surface-2 p-2.5">
              <RawText raw={selected.text} table={catalog.table} />
            </div>
            <GameBox raw={selected.text} settings={catalog.index.settings} table={catalog.table} font={gameFont(catalog.index.game, language.locale, s.type)} speaker={s.actor || undefined} />
            <div className="mt-2 flex items-center justify-between text-xs text-muted">
              <PersonLink person={selected.author} credit={selected.credit} showLevel={false} />
              <span>
                +{selected.up} / −{selected.down}
                {detail.data?.state?.mode === 'locked' ? ' · locked' : detail.data?.state?.mode === 'manual' ? ' · chosen by a maintainer' : ''}
              </span>
            </div>
          </>
        ) : (
          <p className="text-sm text-muted">
            {detail.data?.state?.mode === 'locked' ? 'Locked to the original text.' : 'Nothing selected yet. Vote for a variant or add your own.'}
          </p>
        )}
      </RefCard>

      {s.base && (
        <RefCard title="Current retranslation" action={<CopyRaw raw={s.base} />}>
          <RawText raw={s.base} table={catalog.table} />
        </RefCard>
      )}
      {fallbackText && (
        <RefCard title={`Fallback · ${fallback.data?.name ?? ''}`}>
          <RawText raw={fallbackText} table={catalog.table} />
        </RefCard>
      )}
      {s.jp && (
        <RefCard title="Japanese">
          <div className="mb-3 rounded-lg bg-surface-2 p-2.5">
            <RawText raw={s.jp} table={catalog.table} />
          </div>
          <GameBox raw={s.jp} settings={catalog.index.settings} table={catalog.table} font={gameFont(catalog.index.game, 'ja', s.type)} />
        </RefCard>
      )}
      {s.en && (
        <RefCard title="Community English">
          <p className="text-sm">{s.en}</p>
        </RefCard>
      )}
      {s.notes && (
        <RefCard title="Notes">
          <p className="whitespace-pre-wrap text-sm text-muted">{s.notes}</p>
        </RefCard>
      )}
      {language.style_guide.trim() && (
        <details className="rounded-xl border border-line bg-surface p-3.5">
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-muted">Style guide</summary>
          <p className="mt-2 whitespace-pre-wrap text-sm">{language.style_guide}</p>
        </details>
      )}
      <Memory languageId={language.id} keyName={keyName} />
      <Comments keyName={keyName} />
    </div>
  );
}
