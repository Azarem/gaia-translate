import type { CodeCategory, CodeSpec, LockRules } from './types.ts';

/**
 * Raw game strings look like `[DEF][TPL:2]Ha ha ha![N]You're awake.[FIN]Next page.[END]`.
 * A token is either literal text or a bracketed control code. Parsing is lossless:
 * `serialize(parse(raw)) === raw` for every input.
 */
export type Token = TextToken | CodeToken;

export interface TextToken {
  t: 'text';
  v: string;
}

export interface CodeToken {
  t: 'code';
  /** Upper-case code name (`PAL`), empty for the odd `[::]` marker. */
  name: string;
  /** Everything after the first `:`, or undefined. */
  arg?: string;
  /** Exact text between the brackets. */
  body: string;
}

const CODE_RE = /\[([^[\]]*)\]/g;

export function parse(raw: string): Token[] {
  const tokens: Token[] = [];
  let last = 0;
  CODE_RE.lastIndex = 0;
  for (let m = CODE_RE.exec(raw); m; m = CODE_RE.exec(raw)) {
    if (m.index > last) tokens.push({ t: 'text', v: raw.slice(last, m.index) });
    const body = m[1] ?? '';
    const colon = body.indexOf(':');
    const name = colon === -1 ? body : body.slice(0, colon);
    const token: CodeToken = { t: 'code', name, body };
    if (colon !== -1) token.arg = body.slice(colon + 1);
    tokens.push(token);
    last = m.index + m[0].length;
  }
  if (last < raw.length) tokens.push({ t: 'text', v: raw.slice(last) });
  return tokens;
}

export function serialize(tokens: readonly Token[]): string {
  let out = '';
  for (const tok of tokens) out += tok.t === 'text' ? tok.v : `[${tok.body}]`;
  return out;
}

/** Index of codes by name for category lookups. */
export type CodeTable = ReadonlyMap<string, CodeSpec>;

export function buildCodeTable(codes: readonly CodeSpec[]): CodeTable {
  return new Map(codes.map((c) => [c.name, c]));
}

export function categoryOf(tok: CodeToken, table: CodeTable): CodeCategory {
  return table.get(tok.name)?.category ?? 'struct';
}

/** Leading run of header codes (`[DEF][TPL:27]`), skipping palette and timing codes. */
export function headerOf(tokens: readonly Token[], table: CodeTable): string[] {
  const out: string[] = [];
  for (const tok of tokens) {
    if (tok.t === 'code' && categoryOf(tok, table) === 'header') out.push(tok.body);
    else if (tok.t === 'code' && (categoryOf(tok, table) === 'style' || categoryOf(tok, table) === 'timing')) continue;
    else break;
  }
  return out;
}

/** Compiled lock rules for one game (build once, reuse for bulk validation). */
export interface Locks {
  frame: RegExp;
  freeArgs: ReadonlySet<string>;
}

export function buildLocks(rules: LockRules): Locks {
  return { frame: new RegExp(rules.frame), freeArgs: new Set(rules.freeArgs) };
}

/**
 * The part of the leading header a translator may not change: everything except the window frame
 * (`DEF`, `TPL:27`, ...), which may be swapped for any other frame but must be present when the original has one.
 */
export function lockedHeader(tokens: readonly Token[], table: CodeTable, locks: Locks): { frame: boolean; rest: string[] } {
  const header = headerOf(tokens, table);
  const first = header[0];
  if (first !== undefined && locks.frame.test(first)) return { frame: true, rest: header.slice(1) };
  return { frame: false, rest: header };
}

/**
 * Structural engine codes (`struct` category) that must survive translation, normalised so that codes with free
 * arguments (screen position, box size) compare by name only. Order is irrelevant.
 */
export function lockedStructure(tokens: readonly Token[], table: CodeTable, locks: Locks): string[] {
  const out: string[] = [];
  for (const tok of tokens) {
    if (tok.t !== 'code' || categoryOf(tok, table) !== 'struct') continue;
    out.push(locks.freeArgs.has(tok.name) ? tok.name : tok.body);
  }
  return out.sort();
}

/** Distinct variable codes (`[NAM:0]`) used by a string. */
export function variablesOf(tokens: readonly Token[], table: CodeTable): Set<string> {
  const out = new Set<string>();
  for (const tok of tokens) if (tok.t === 'code' && categoryOf(tok, table) === 'var') out.add(tok.body);
  return out;
}

/** The terminating code of a string, if it has one. */
export function terminatorOf(tokens: readonly Token[], table: CodeTable): string | undefined {
  for (let i = tokens.length - 1; i >= 0; i--) {
    const tok = tokens[i]!;
    if (tok.t === 'code' && categoryOf(tok, table) === 'end') return tok.body;
    if (tok.t === 'text' && tok.v.trim() !== '') return undefined;
  }
  return undefined;
}

/** True when the original has visible text or a variable, i.e. there is something to translate. */
export function isTranslatable(tokens: readonly Token[], table: CodeTable): boolean {
  return tokens.some((t) => (t.t === 'text' && t.v.trim() !== '') || (t.t === 'code' && categoryOf(t, table) === 'var'));
}

export interface Page {
  lines: Token[][];
}

/** Split a token list into pages (separated by `page` codes) and lines (separated by `line` codes). */
export function paginate(tokens: readonly Token[], table: CodeTable): Page[] {
  const pages: Page[] = [{ lines: [[]] }];
  for (const tok of tokens) {
    const page = pages[pages.length - 1]!;
    const line = page.lines[page.lines.length - 1]!;
    if (tok.t === 'code') {
      const cat = categoryOf(tok, table);
      if (cat === 'line') {
        page.lines.push([]);
        continue;
      }
      if (cat === 'page') {
        pages.push({ lines: [[]] });
        continue;
      }
    }
    line.push(tok);
  }
  return pages;
}

/** Display width of a line in glyph cells. Variable codes use the per-game placeholder width. */
export function lineWidth(line: readonly Token[], table: CodeTable, varWidth: Readonly<Record<string, number>>): number {
  let width = 0;
  for (const tok of line) {
    if (tok.t === 'text') width += [...tok.v].length;
    else if (categoryOf(tok, table) === 'var') width += varWidth[tok.name] ?? 0;
  }
  return width;
}

/** Visible text only (no codes), used for searching and the plain-language view. */
export function plainText(raw: string): string {
  return parse(raw)
    .map((t) => (t.t === 'text' ? t.v : ''))
    .join('');
}

/** Editor representation: `[N]` becomes a real newline so translators see lines. */
export function toEditorText(raw: string): string {
  return raw.replace(/\[N\]/g, '\n');
}

export function fromEditorText(edited: string): string {
  return edited.replace(/\r\n?/g, '\n').replace(/\n/g, '[N]');
}

/**
 * Cheap, dependency free similarity in [0,1] based on character trigrams.
 * Mirrors Postgres `pg_trgm.similarity` closely enough for client-side hints
 * (the database is authoritative for the vote-reset rule).
 */
export function trigramSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const set = new Set<string>();
    for (const word of s.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
      if (!word) continue;
      const padded = `  ${word} `;
      for (let i = 0; i < padded.length - 2; i++) set.add(padded.slice(i, i + 3));
    }
    return set;
  };
  const ga = grams(a);
  const gb = grams(b);
  if (ga.size === 0 && gb.size === 0) return 1;
  let shared = 0;
  for (const g of ga) if (gb.has(g)) shared++;
  return shared / (ga.size + gb.size - shared);
}
