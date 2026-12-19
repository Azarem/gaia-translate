import { useVirtualizer } from '@tanstack/react-virtual';
import clsx from 'clsx';
import { Lock, MessageSquare, Search, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { plainText } from '@gaia-translate/shared';
import type { StringStatus } from '@gaia-translate/shared';
import { STATUS_LABEL, statusOf } from '@/lib/format.ts';
import { Select } from '@/ui/primitives.tsx';
import { useWorkspace } from './context.tsx';
import { activeFilterCount, useFilteredKeys, useFilters, type Filters } from './filters.ts';

const dot: Record<StringStatus, string> = {
  untranslated: 'bg-line',
  proposed: 'bg-warn',
  selected: 'bg-good',
  locked: 'bg-brand',
};

function FilterPanel({ filters, set, reset }: { filters: Filters; set: (p: Partial<Filters>) => void; reset: () => void }) {
  const { catalog, perms } = useWorkspace();
  return (
    <div className="space-y-3 border-b border-line bg-surface-2/50 p-3">
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-muted">
          Scene
          <Select className="mt-1 h-9" value={filters.scene} onChange={(e) => set({ scene: e.target.value })}>
            <option value="">All scenes</option>
            {catalog.scenes.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name} ({s.count})
              </option>
            ))}
          </Select>
        </label>
        <label className="text-xs text-muted">
          Chapter
          <Select className="mt-1 h-9" value={filters.chapter} onChange={(e) => set({ chapter: e.target.value })}>
            <option value="">All chapters</option>
            {catalog.chapters.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name} ({s.count})
              </option>
            ))}
          </Select>
        </label>
        <label className="text-xs text-muted">
          Type
          <Select className="mt-1 h-9" value={filters.kind} onChange={(e) => set({ kind: e.target.value })}>
            <option value="text">All text</option>
            <option value="dialog">Dialog</option>
            <option value="name">Names</option>
            <option value="menu">Menus</option>
            <option value="all">Including system</option>
          </Select>
        </label>
        <label className="text-xs text-muted">
          Status
          <Select className="mt-1 h-9" value={filters.status} onChange={(e) => set({ status: e.target.value as Filters['status'] })}>
            <option value="all">Any status</option>
            {(Object.keys(STATUS_LABEL) as StringStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {perms.signedIn && (
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={filters.mine} onChange={(e) => set({ mine: e.target.checked })} /> My submissions
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={filters.vote} onChange={(e) => set({ vote: e.target.checked })} /> Needs my vote
          </label>
        </div>
      )}
      <button className="text-xs text-brand hover:underline" onClick={reset}>
        Clear filters
      </button>
    </div>
  );
}

export function StringList({ selectedKey, onPick }: { selectedKey: string | undefined; onPick?: () => void }) {
  const { catalog, overview, game, language } = useWorkspace();
  const [filters, set, reset] = useFilters();
  const keys = useFilteredKeys(filters);
  const { search } = useLocation();
  const [open, setOpen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const active = activeFilterCount(filters);

  const virtual = useVirtualizer({
    count: keys.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 68,
    overscan: 8,
  });

  // Keep the selected string in view when it changes (keyboard navigation, deep links).
  useEffect(() => {
    if (!selectedKey) return;
    const i = keys.indexOf(selectedKey);
    if (i >= 0) virtual.scrollToIndex(i, { align: 'auto' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <div className="space-y-2 border-b border-line p-3">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={filters.q}
              onChange={(e) => set({ q: e.target.value })}
              placeholder="Search text, key or notes"
              aria-label="Search strings"
              className="h-10 w-full rounded-lg border border-line bg-surface pl-9 pr-8 text-sm placeholder:text-muted/70 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30"
            />
            {filters.q && (
              <button className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted hover:text-fg" aria-label="Clear search" onClick={() => set({ q: '' })}>
                <X className="size-4" />
              </button>
            )}
          </div>
          <button
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-label="Filters"
            className={clsx('relative grid size-10 shrink-0 place-items-center rounded-lg border', open || active ? 'border-brand bg-brand-soft text-brand' : 'border-line text-muted hover:bg-surface-2')}
          >
            <SlidersHorizontal className="size-4" />
            {active > 0 && <span className="absolute -right-1 -top-1 grid size-4 place-items-center rounded-full bg-brand text-[10px] text-brand-fg">{active}</span>}
          </button>
        </div>
        <p className="text-xs text-muted" aria-live="polite">
          {keys.length.toLocaleString()} of {catalog.strings.length.toLocaleString()} strings
        </p>
      </div>
      {open && <FilterPanel filters={filters} set={set} reset={reset} />}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto" role="list" aria-label="Strings">
        {keys.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted">No strings match these filters.</p>
        ) : (
          <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
            {virtual.getVirtualItems().map((item) => {
              const key = keys[item.index]!;
              const s = catalog.byKey.get(key)!;
              const row = overview.get(key);
              const status = statusOf(row);
              const isSel = key === selectedKey;
              return (
                <Link
                  key={key}
                  role="listitem"
                  to={{ pathname: `/g/${game}/${language.code}/s/${key}`, search }}
                  onClick={onPick}
                  aria-current={isSel ? 'true' : undefined}
                  className={clsx(
                    'absolute inset-x-0 flex flex-col justify-center gap-0.5 border-b border-line/70 px-3 outline-none focus-visible:bg-surface-2',
                    isSel ? 'bg-brand-soft' : 'hover:bg-surface-2',
                  )}
                  style={{ top: 0, height: item.size, transform: `translateY(${item.start}px)` }}
                >
                  <div className="flex items-center gap-2 text-[11px] text-muted">
                    <span className={clsx('size-2 shrink-0 rounded-full', dot[status])} title={STATUS_LABEL[status]} />
                    <span className="font-mono">{key}</span>
                    <span className="truncate">{s.scene}</span>
                    <span className="ml-auto flex shrink-0 items-center gap-2">
                      {row?.unv && <span className="size-1.5 rounded-full bg-brand" title="Needs your vote" />}
                      {row?.mine && <span className="rounded bg-good-soft px-1 text-good">yours</span>}
                      {status === 'locked' && <Lock className="size-3" />}
                      {row && row.n > 0 && (
                        <span className="flex items-center gap-0.5">
                          <MessageSquare className="size-3" /> {row.n}
                        </span>
                      )}
                    </span>
                  </div>
                  <p className="line-clamp-2 text-sm leading-snug">{plainText(s.us) || <span className="text-muted">(no text)</span>}</p>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** Ordered keys for prev/next navigation in the detail pane. */
export function useNeighbours(key: string | undefined) {
  const [filters] = useFilters();
  const keys = useFilteredKeys(filters);
  const i = key ? keys.indexOf(key) : -1;
  return { prev: i > 0 ? keys[i - 1] : undefined, next: i >= 0 && i < keys.length - 1 ? keys[i + 1] : undefined, index: i, total: keys.length };
}
