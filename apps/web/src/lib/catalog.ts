import { useQuery } from '@tanstack/react-query';
import MiniSearch from 'minisearch';
import {
  buildCodeTable,
  buildLocks,
  plainText,
  type CatalogIndex,
  type CatalogString,
  type CodeTable,
  type Locks,
} from '@gaia-translate/shared';

export interface Catalog {
  index: CatalogIndex;
  strings: CatalogString[];
  byKey: Map<string, CatalogString>;
  position: Map<string, number>;
  table: CodeTable;
  locks: Locks;
  search: MiniSearch<SearchDoc>;
  scenes: { name: string; count: number }[];
  chapters: { name: string; count: number }[];
}

interface SearchDoc {
  key: string;
  text: string;
  jp: string;
  en: string;
  base: string;
  notes: string;
}

const base = import.meta.env.BASE_URL;

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  return (await res.json()) as T;
}

/** Loads the static string catalog of a game (cached by content hash) and builds the search index. */
export async function loadCatalog(game: string): Promise<Catalog> {
  const index = await fetchJson<CatalogIndex>(`${base}catalog/${game}/index.json`);
  const strings = await fetchJson<CatalogString[]>(`${base}catalog/${game}/${index.stringsFile}`);
  const table = buildCodeTable(index.settings.codes);
  const search = new MiniSearch<SearchDoc>({
    idField: 'key',
    fields: ['key', 'text', 'jp', 'en', 'base', 'notes'],
    searchOptions: { prefix: true, fuzzy: 0.15, combineWith: 'AND', boost: { text: 2, key: 3 } },
  });
  search.addAll(
    strings.map((s) => ({
      key: s.key,
      text: plainText(s.us),
      jp: s.jp ? plainText(s.jp) : '',
      en: s.en ?? '',
      base: s.base ? plainText(s.base) : '',
      notes: s.notes ?? '',
    })),
  );
  const count = (pick: (s: CatalogString) => string) => {
    const m = new Map<string, number>();
    for (const s of strings) m.set(pick(s), (m.get(pick(s)) ?? 0) + 1);
    return [...m].map(([name, n]) => ({ name, count: n }));
  };
  return {
    index,
    strings,
    byKey: new Map(strings.map((s) => [s.key, s])),
    position: new Map(strings.map((s, i) => [s.key, i])),
    table,
    locks: buildLocks(index.settings.lock),
    search,
    scenes: count((s) => s.scene).sort((a, b) => a.name.localeCompare(b.name)),
    chapters: count((s) => s.chapter).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
  };
}

export function useCatalog(game: string | undefined) {
  return useQuery({
    queryKey: ['catalog', game],
    enabled: Boolean(game),
    queryFn: () => loadCatalog(game!),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: 1,
  });
}
