import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import type { StringStatus } from '@gaia-translate/shared';
import { statusOf } from '@/lib/format.ts';
import { useWorkspace } from './context.tsx';

export interface Filters {
  q: string;
  scene: string;
  chapter: string;
  /** `text` = every translatable kind (default), `all` includes system strings. */
  kind: string;
  status: StringStatus | 'all';
  mine: boolean;
  vote: boolean;
}

export const DEFAULT_FILTERS: Filters = { q: '', scene: '', chapter: '', kind: 'text', status: 'all', mine: false, vote: false };

const STATUSES = new Set(['untranslated', 'proposed', 'selected', 'locked']);

export function useFilters(): [Filters, (patch: Partial<Filters>) => void, () => void] {
  const [params, setParams] = useSearchParams();
  const filters = useMemo<Filters>(() => {
    const status = params.get('status') ?? '';
    return {
      q: params.get('q') ?? '',
      scene: params.get('scene') ?? '',
      chapter: params.get('chapter') ?? '',
      kind: params.get('kind') ?? 'text',
      status: STATUSES.has(status) ? (status as StringStatus) : 'all',
      mine: params.get('mine') === '1',
      vote: params.get('vote') === '1',
    };
  }, [params]);

  const set = useCallback(
    (patch: Partial<Filters>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          const merged = { ...filters, ...patch };
          const write = (k: string, v: string, def = '') => (v && v !== def && v !== 'all' ? next.set(k, v) : next.delete(k));
          write('q', merged.q);
          write('scene', merged.scene);
          write('chapter', merged.chapter);
          write('kind', merged.kind, 'text');
          write('status', merged.status);
          write('mine', merged.mine ? '1' : '');
          write('vote', merged.vote ? '1' : '');
          return next;
        },
        { replace: true },
      );
    },
    [filters, setParams],
  );
  const reset = useCallback(() => setParams((prev) => {
    const next = new URLSearchParams(prev);
    for (const k of ['q', 'scene', 'chapter', 'kind', 'status', 'mine', 'vote']) next.delete(k);
    return next;
  }, { replace: true }), [setParams]);
  return [filters, set, reset];
}

export function activeFilterCount(f: Filters): number {
  return (f.scene ? 1 : 0) + (f.chapter ? 1 : 0) + (f.kind !== 'text' ? 1 : 0) + (f.status !== 'all' ? 1 : 0) + (f.mine ? 1 : 0) + (f.vote ? 1 : 0);
}

/** Keys of the strings that match the filters, in catalog order (or relevance order when searching). */
export function useFilteredKeys(f: Filters): string[] {
  const { catalog, overview } = useWorkspace();
  return useMemo(() => {
    let keys: string[];
    const q = f.q.trim();
    if (q) {
      const seen = new Set<string>();
      keys = [];
      for (const hit of catalog.search.search(q)) {
        const key = String(hit.id);
        if (!seen.has(key)) {
          seen.add(key);
          keys.push(key);
        }
      }
    } else {
      keys = catalog.strings.map((s) => s.key);
    }
    return keys.filter((key) => {
      const s = catalog.byKey.get(key)!;
      if (f.kind === 'text' ? s.kind === 'system' : f.kind !== 'all' && s.kind !== f.kind) return false;
      if (f.scene && s.scene !== f.scene) return false;
      if (f.chapter && s.chapter !== f.chapter) return false;
      const row = overview.get(key);
      if (f.status !== 'all' && statusOf(row) !== f.status) return false;
      if (f.mine && !row?.mine) return false;
      if (f.vote && !row?.unv) return false;
      return true;
    });
  }, [catalog, overview, f]);
}
