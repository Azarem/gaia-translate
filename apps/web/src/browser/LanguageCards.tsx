import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Globe, Lock, Star, Users } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useLocation } from 'react-router';
import { rating10 } from '@gaia-translate/shared';
import { api } from '@/lib/api.ts';
import type { Catalog } from '@/lib/catalog.ts';
import { timeAgo } from '@/lib/format.ts';
import type { BoardCard } from '@/lib/types.ts';
import { gameFont } from '@/fonts/index.ts';
import { GameBox } from '@/ui/GameText.tsx';
import { Badge, EmptyState, Spinner } from '@/ui/primitives.tsx';
import { useLanguageChoice } from './language.ts';

function CardView({ card, catalog, game, keyName, active }: { card: BoardCard; catalog: Catalog; game: string; keyName: string; active: boolean }) {
  const v = card.variant;
  const search = window.location.search;
  return (
    <article className={`min-w-0 rounded-xl border bg-surface p-4 ${active ? 'border-brand ring-1 ring-brand' : 'border-line'}`}>
      <header className="mb-3 flex items-center gap-2">
        <Globe className="size-4 text-muted" />
        <h2 className="font-semibold">
          {card.name}
          {card.native_name && card.native_name !== card.name && <span className="font-normal text-muted"> ({card.native_name})</span>}
        </h2>
        {card.base ? (
          <Badge>
            <Lock className="size-3" /> ROM
          </Badge>
        ) : (
          v?.selected && <Badge tone="good">Selected</Badge>
        )}
        {!card.base && (
          <Link
            to={{ pathname: `/g/${game}/${card.code}/s/${keyName}`, search }}
            className="ml-auto flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-surface-2"
          >
            <Users className="size-4" /> Community
          </Link>
        )}
      </header>
      {v ? (
        <>
          <div className="rounded-lg bg-[#0c1222] p-3">
            <GameBox raw={v.text} settings={catalog.index.settings} table={catalog.table} font={gameFont(game, card.locale, catalog.byKey.get(keyName)?.type)} />
          </div>
          <footer className="mt-3 flex items-center gap-3 text-sm">
            {!card.base && (
              <span className="flex items-center gap-1.5 rounded-lg bg-brand px-2.5 py-1 font-semibold text-brand-fg">
                <Star className="size-3.5 fill-current" /> {rating10(v.up, v.down).toFixed(1)}
                <span className="font-normal opacity-80">· {v.up + v.down}</span>
              </span>
            )}
            <span className="ml-auto text-xs text-muted">
              {card.base ? 'Original ROM text' : `${v.author ?? 'Someone'} · ${timeAgo(v.updated_at)}`}
            </span>
          </footer>
        </>
      ) : (
        <p className="rounded-lg bg-surface-2 px-4 py-8 text-center text-sm italic text-muted">Unmapped</p>
      )}
    </article>
  );
}

/** String id, chapter, scene and source file on one line. Chapter and scene filter the string list. */
function Breadcrumbs({ keyName, chapter, scene, source }: { keyName: string; chapter: string; scene: string; source: string }) {
  const { pathname, search } = useLocation();
  const filtered = (values: Record<string, string>) => {
    const next = new URLSearchParams(search);
    next.delete('q');
    next.delete('chapter');
    next.delete('scene');
    for (const [k, v] of Object.entries(values)) if (v) next.set(k, v);
    return { pathname, search: next.toString() };
  };
  const crumb = 'truncate rounded px-1 hover:bg-surface-2 hover:text-fg';
  const items = [
    <span key="key" className="shrink-0 px-1 font-mono font-semibold text-fg" aria-current="page">
      {keyName}
    </span>,
    chapter && (
      <Link key="chapter" to={filtered({ chapter })} className={crumb} title={`Show strings in ${chapter}`}>
        {chapter}
      </Link>
    ),
    scene && (
      <Link key="scene" to={filtered({ chapter, scene })} className={crumb} title={`Show strings in ${scene}`}>
        {scene}
      </Link>
    ),
    source && (
      <span key="source" className="truncate px-1 font-mono text-xs" title="Source file">
        {source}
      </span>
    ),
  ].filter(Boolean);
  return (
    <ol className="flex min-w-0 items-center whitespace-nowrap text-sm text-muted">
      {items.map((item, i) => (
        <li key={i} className={`flex items-center ${i === 0 ? 'shrink-0' : 'min-w-0'}`}>
          {i > 0 && <ChevronRight className="size-3.5 shrink-0 opacity-60" aria-hidden />}
          {item}
        </li>
      ))}
    </ol>
  );
}

/** The center pane: every language's current variant for the selected string. */
export function LanguageCards({ game, keyName, catalog, activeCode }: { game: string; keyName: string; catalog: Catalog; activeCode?: string }) {
  const board = useQuery({ queryKey: ['board', game, keyName], queryFn: () => api.stringBoard(game, keyName) });
  const choice = useLanguageChoice(game);
  const pinned = choice.selected?.code;
  const summary = catalog.byKey.get(keyName);
  const cards = useMemo(() => {
    const list = [...(board.data ?? [])];
    if (!pinned) return list;
    return list.sort((a, b) => Number(b.code === pinned) - Number(a.code === pinned));
  }, [board.data, pinned]);
  if (board.isPending) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner className="size-7" />
      </div>
    );
  }
  if (board.isError || !summary) return <EmptyState title="Couldn't load this string" />;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <nav aria-label="Breadcrumb" className="sticky top-0 z-10 border-b border-line bg-bg/95 px-4 py-2 backdrop-blur">
        <Breadcrumbs keyName={keyName} chapter={summary.chapter} scene={summary.scene} source={summary.actor} />
      </nav>
      <div className="@container min-h-0">
        <div className="grid grid-cols-1 items-start gap-3 p-4 @min-[40rem]:grid-cols-2 @min-[64rem]:grid-cols-3">
          {cards.map((card) => (
            <CardView key={card.id} card={card} catalog={catalog} game={game} keyName={keyName} active={card.code === pinned || card.code === activeCode} />
          ))}
        </div>
      </div>
    </div>
  );
}
