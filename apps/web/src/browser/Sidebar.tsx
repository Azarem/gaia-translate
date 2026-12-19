import { useQuery } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import clsx from 'clsx';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { plainText } from '@gaia-translate/shared';
import type { Catalog } from '@/lib/catalog.ts';
import { api } from '@/lib/api.ts';
import { Select } from '@/ui/primitives.tsx';
import { useLanguageChoice } from './language.ts';

function useQueryParam(name: string): [string, (value: string) => void] {
  const [params, setParams] = useSearchParams();
  const set = (value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(name, value);
        else next.delete(name);
        return next;
      },
      { replace: true },
    );
  return [params.get(name) ?? '', set];
}

/** Left sidebar: language, chapter and scene, then every registered string grouped by scene. */
export function Sidebar({ catalog, game, code, selectedKey }: { catalog: Catalog; game: string; code?: string; selectedKey?: string }) {
  const choice = useLanguageChoice(game);
  const [chapter, setChapter] = useQueryParam('chapter');
  const [scene, setScene] = useQueryParam('scene');
  const [q, setQ] = useQueryParam('q');
  const languageCode = choice.selected?.code;
  const previews = useQuery({
    queryKey: ['previews', game, languageCode],
    enabled: Boolean(languageCode),
    queryFn: () => api.languagePreviews(game, languageCode!),
    staleTime: 60_000,
  });

  const keys = useMemo(() => {
    const query = q.trim();
    let list = query ? catalog.search.search(query).map((h) => String(h.id)) : catalog.strings.map((s) => s.key);
    list = list.filter((key) => {
      const s = catalog.byKey.get(key);
      if (!s) return false;
      if (chapter && s.chapter !== chapter) return false;
      if (scene && s.scene !== scene) return false;
      return true;
    });
    return list;
  }, [catalog, q, chapter, scene]);

  const grouped = !q.trim();
  const scenes = useMemo(() => {
    const order: string[] = [];
    const byScene = new Map<string, string[]>();
    for (const key of keys) {
      const name = catalog.byKey.get(key)!.scene;
      if (!byScene.has(name)) {
        byScene.set(name, []);
        order.push(name);
      }
      byScene.get(name)!.push(key);
    }
    return order.map((name) => ({ name, keys: byScene.get(name)! }));
  }, [keys, catalog]);

  const selectedScene = selectedKey ? catalog.byKey.get(selectedKey)?.scene : undefined;
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggle = (name: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  type Row = { kind: 'group'; name: string; count: number } | { kind: 'string'; key: string };
  const rows = useMemo<Row[]>(() => {
    if (!grouped) return keys.map((key) => ({ kind: 'string', key }));
    const out: Row[] = [];
    for (const group of scenes) {
      out.push({ kind: 'group', name: group.name, count: group.keys.length });
      if (!collapsed.has(group.name)) for (const key of group.keys) out.push({ kind: 'string', key });
    }
    return out;
  }, [grouped, keys, scenes, collapsed]);

  const scroller = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: (i) => (rows[i]?.kind === 'group' ? 36 : 68), overscan: 12 });

  const href = (key: string) => ({ pathname: code ? `/g/${game}/${code}/s/${key}` : `/g/${game}/s/${key}`, search: window.location.search });
  const preview = (key: string): { text: string; unmapped: boolean } => {
    if (!previews.data) return { text: '', unmapped: false };
    if (!Object.hasOwn(previews.data, key)) return { text: 'Unmapped', unmapped: true };
    const text = plainText(previews.data[key] ?? '').replace(/\s+/g, ' ').trim();
    return { text, unmapped: false };
  };

  useEffect(() => {
    if (!selectedKey) return;
    const index = rows.findIndex((r) => r.kind === 'string' && r.key === selectedKey);
    if (index >= 0) virtual.scrollToIndex(index, { align: 'auto' });
    // Only when the selection changes, not on every filter keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <div className="space-y-3 border-b border-line p-3">
        <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted">
          Language
          <Select
            className="mt-1 h-9 normal-case"
            value={languageCode ?? ''}
            onChange={(e) => choice.setCode(e.target.value)}
            aria-label="Language"
            disabled={choice.list.length === 0}
          >
            {choice.list.map((l) => (
              <option key={l.id} value={l.code}>
                {l.name}
                {l.native_name && l.native_name !== l.name ? ` (${l.native_name})` : ''}
              </option>
            ))}
          </Select>
        </label>
        <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted">
          Chapter
          <Select className="mt-1 h-9 normal-case" value={chapter} onChange={(e) => setChapter(e.target.value)} aria-label="Chapter">
            <option value="">All chapters</option>
            {catalog.chapters.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted">
          Scene
          <Select className="mt-1 h-9 normal-case" value={scene} onChange={(e) => setScene(e.target.value)} aria-label="Scene">
            <option value="">All scenes</option>
            {catalog.scenes.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name}
              </option>
            ))}
          </Select>
        </label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search text or id"
            aria-label="Search strings"
            className="h-9 w-full rounded-lg border border-line bg-surface pl-9 pr-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30"
          />
        </div>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto" role="list" aria-label="Strings">
        {rows.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted">No strings match.</p>
        ) : (
          <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
            {virtual.getVirtualItems().map((item) => {
              const row = rows[item.index]!;
              if (row.kind === 'group') {
                const open = !collapsed.has(row.name);
                return (
                  <button
                    key={`g-${row.name}`}
                    type="button"
                    onClick={() => toggle(row.name)}
                    aria-expanded={open}
                    className={clsx('absolute inset-x-0 flex items-center gap-2 px-3 text-left text-sm hover:bg-surface-2', selectedScene === row.name && 'text-brand')}
                    style={{ top: 0, height: item.size, transform: `translateY(${item.start}px)` }}
                  >
                    {open ? <ChevronDown className="size-4 text-muted" /> : <ChevronRight className="size-4 text-muted" />}
                    <span className="truncate font-medium">{row.name}</span>
                    <span className="ml-auto shrink-0 text-xs text-muted">{row.count}</span>
                  </button>
                );
              }
              const active = row.key === selectedKey;
              const line = preview(row.key);
              return (
                <Link
                  key={row.key}
                  role="listitem"
                  to={href(row.key)}
                  aria-current={active ? 'true' : undefined}
                  className={clsx('absolute inset-x-0 flex flex-col justify-center border-b border-line/60 px-3', active ? 'bg-brand-soft' : 'hover:bg-surface-2')}
                  style={{ top: 0, height: item.size, transform: `translateY(${item.start}px)` }}
                >
                  <span className={clsx('line-clamp-2 text-sm', line.unmapped && 'italic text-muted')}>{previews.isPending ? '…' : line.text || '—'}</span>
                  <span className="font-mono text-[11px] text-muted">{row.key}</span>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
