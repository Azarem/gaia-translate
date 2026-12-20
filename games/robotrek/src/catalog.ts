import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { buildCodeTable, isTranslatable, parse } from '../../../packages/shared/src/codec.ts';
import { robotrekSettings } from '../../../packages/shared/src/games/robotrek.ts';
import type { CatalogString, CatalogTemplates, StringKind, StringType, TemplateSpec } from '../../../packages/shared/src/types.ts';
import { parseCsv } from './csv.ts';

export interface SourcePaths {
  /** Checkout of `gaia-robotrek-baserom` (needs `extracted/`, optionally `string_tables/`). */
  baserom: string;
  /** Checkout of `RobotrekRetranslated` (needs `modules/base`, optionally `scripts/chapterNN_ids.json`). */
  retranslation: string;
}

/**
 * One string of the assembly: `string_XXXXXX \`dialogue\`` or `consolestring_XXXXXX ~menu text~`, with `!` after the
 * label in patches that replace it.
 */
const STRING_LINE = /^\s*(string|consolestring)_([0-9A-Fa-f]+)(!?)\s+(?:`([^`]*)`|~([^~]*)~)\s*$/;

interface StringLine {
  key: string;
  type: StringType;
  override: boolean;
  text: string;
}

function matchString(line: string): StringLine | undefined {
  const m = STRING_LINE.exec(line);
  if (!m) return undefined;
  return { key: normalizeKey(m[2]!), type: m[1] === 'consolestring' ? 'console' : 'string', override: m[3] === '!', text: m[4] ?? m[5]! };
}

/**
 * The compression dictionary. Its `string_` rows are word fragments the engine pastes into other
 * strings, not text of their own, so every scan skips this file.
 */
const SKIP_ASM = new Set(['string_table_0FB654.asm']);

export function normalizeKey(id: string): string {
  return id.replace(/^0x/i, '').toUpperCase().padStart(6, '0');
}

function walk(dir: string, ext: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir).sort()) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, ext, out);
    else if (entry.endsWith(ext)) out.push(full);
  }
  return out;
}

interface ExtractedString {
  key: string;
  type: StringType;
  us: string;
  scene: string;
  area?: string;
  actor: string;
}

const PAIR_HEADER = { us: 'addr (us)', jp: 'addr (jp)' };

/**
 * Japanese ROM text keyed by the North American string id.
 *
 * The Japanese extraction (`extracted-jp/**\/*.asm`) uses the Japanese ROM's own addresses, so the string id and the
 * scene names always come from the US files. `string_tables/*.csv` supplies only the address pair (`Addr (US)`,
 * `Addr (JP)`); the text itself is read from the assembly, never from the spreadsheet's Raw column.
 */
export function readJapanese(baserom: string): Map<string, string> {
  const byJpAddress = new Map<string, string>();
  const root = path.join(baserom, 'extracted-jp');
  if (existsSync(root)) {
    for (const file of walk(root, '.asm')) {
      if (SKIP_ASM.has(path.basename(file))) continue;
      for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
        const m = matchString(line);
        if (m) byJpAddress.set(m.key, m.text);
      }
    }
  }
  const paired = new Map<string, string>();
  const tables = path.join(baserom, 'string_tables');
  if (!existsSync(tables) || byJpAddress.size === 0) return paired;
  for (const file of readdirSync(tables).filter((f) => f.endsWith('.csv')).sort()) {
    const table = parseCsv(readFileSync(path.join(tables, file), 'utf8'));
    const header = table[0]?.map((h) => h.trim().toLowerCase());
    if (!header) continue;
    const iUs = header.indexOf(PAIR_HEADER.us);
    const iJp = header.indexOf(PAIR_HEADER.jp);
    if (iUs === -1 || iJp === -1) continue;
    for (const row of table.slice(1)) {
      const us = (row[iUs] ?? '').trim();
      const jp = (row[iJp] ?? '').trim();
      if (!/^[0-9A-Fa-f]+$/.test(us) || !/^[0-9A-Fa-f]+$/.test(jp)) continue;
      const text = byJpAddress.get(normalizeKey(jp));
      if (text !== undefined) paired.set(normalizeKey(us), text);
    }
  }
  return paired;
}

/** Strings of the original US ROM as extracted by GaiaLabs (`extracted/<scene>/[<area>/]actor_XXXXXX.asm`). */
export function readExtracted(baserom: string): ExtractedString[] {
  const root = path.join(baserom, 'extracted');
  const out: ExtractedString[] = [];
  for (const file of walk(root, '.asm')) {
    if (SKIP_ASM.has(path.basename(file))) continue;
    const rel = path.relative(root, file).split(path.sep);
    const actor = path.basename(file, '.asm');
    const scene = rel.length > 1 ? rel[0]! : 'misc';
    const area = rel.length > 2 ? rel[1] : undefined;
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = matchString(line);
      if (!m) continue;
      const entry: ExtractedString = { key: m.key, type: m.type, us: m.text, scene, actor };
      if (area) entry.area = area;
      out.push(entry);
    }
  }
  return out;
}

export interface RetranslatedString {
  key: string;
  text: string;
  chapter: string;
  file: string;
}

/**
 * Overrides (`string_XXXXXX! \`...\``) in the base module patches, joining `\` line continuations. The template
 * file and overrides of template strings are not catalog strings (see `readBaseTemplates`).
 */
export function readRetranslation(retranslation: string): RetranslatedString[] {
  const root = path.join(retranslation, 'modules', 'base');
  if (!existsSync(root)) return [];
  const spec = robotrekSettings.templates;
  const skip = new Set(spec ? templateKeys(spec) : []);
  const out: RetranslatedString[] = [];
  for (const file of walk(root, '.patch.asm')) {
    if (spec && path.basename(file) === spec.file) continue;
    const text = readFileSync(file, 'utf8').replace(/\\\r?\n/g, '');
    const chapterMatch = /chapter_(\d+)/i.exec(path.basename(file));
    const chapter = chapterMatch ? `Chapter ${Number(chapterMatch[1])}` : '';
    for (const line of text.split(/\r?\n/)) {
      const m = matchString(line);
      if (!m || !m.override || skip.has(m.key)) continue;
      out.push({ key: m.key, text: m.text, chapter, file: path.basename(file) });
    }
  }
  return out;
}

/** Catalog keys of a template list's original entries (`string_08D8AA` → `08D8AA`). */
export function templateKeys(spec: TemplateSpec): string[] {
  return spec.labels.map((l) => normalizeKey(l.replace(/^string_/, '')));
}

const LIST_START = /^\s*([A-Za-z0-9_]+?)(!|\+=|\+|\.replace|\.append|\.after)?\s*\[\s*$/;
const LIST_ENTRY = /^\s*&([A-Za-z0-9_]+)\s*(?:;.*)?$/;
const TEXT_LINE = /^\s*([A-Za-z0-9_]+?)(!)?\s+`([^`]*)`\s*$/;

interface AsmLists {
  lists: Map<string, { op: string; labels: string[] }>;
  texts: Map<string, string>;
  /** Labels defined with `!` (overrides of existing strings). */
  overrides: Map<string, string>;
}

/** Pointer lists (`name [ &a &b ]`) and backtick strings of assembly text. */
function scanAsm(text: string, into: AsmLists = { lists: new Map(), texts: new Map(), overrides: new Map() }): AsmLists {
  let open: { op: string; labels: string[] } | undefined;
  for (const line of text.replace(/\\\r?\n/g, '').split(/\r?\n/)) {
    if (open) {
      if (/^\s*\]/.test(line)) open = undefined;
      else {
        const e = LIST_ENTRY.exec(line);
        if (e) open.labels.push(e[1]!);
      }
      continue;
    }
    const l = LIST_START.exec(line);
    if (l) {
      open = { op: l[2] ?? '', labels: [] };
      into.lists.set(l[1]!, open);
      continue;
    }
    const t = TEXT_LINE.exec(line);
    if (t) (t[2] ? into.overrides : into.texts).set(t[1]!, t[3]!);
  }
  return into;
}

function readListFromDir(root: string, list: string): string[] | undefined {
  if (!existsSync(root)) return undefined;
  for (const file of walk(root, '.asm')) {
    const text = readFileSync(file, 'utf8');
    if (!text.includes(list)) continue;
    const asm = scanAsm(text);
    const entry = asm.lists.get(list);
    if (!entry) continue;
    return entry.labels.map((label) => {
      const t = asm.texts.get(label);
      if (t === undefined) throw new Error(`${list}: entry ${label} has no string in ${file}`);
      return t;
    });
  }
  return undefined;
}

/**
 * The original template lists: North American from `extracted/`, Japanese from `extracted-jp/` (empty when the
 * Japanese extraction is missing).
 */
export function readTemplates(baserom: string, spec: TemplateSpec): CatalogTemplates {
  const na = readListFromDir(path.join(baserom, 'extracted'), spec.list);
  if (!na) throw new Error(`Template list ${spec.list} not found in ${baserom}/extracted`);
  if (na.length !== spec.labels.length) throw new Error(`${spec.list} has ${na.length} entries; the settings list ${spec.labels.length}`);
  const jp = spec.jpList ? readListFromDir(path.join(baserom, 'extracted-jp'), spec.jpList) : undefined;
  if (spec.jpList && !jp) console.warn(`Japanese template list ${spec.jpList} not found (run extract-jp in the baserom)`);
  return { na, jp: jp ?? [] };
}

/**
 * The base module's template list: the original list with the base patches applied. Reads both a full rewrite
 * (`list! [...]`, as published) and an additive one (`list+ [...]`), and `string_XXXXXX!` overrides of template
 * strings in any base patch.
 */
export function readBaseTemplates(retranslation: string, spec: TemplateSpec, original: readonly string[]): string[] {
  const root = path.join(retranslation, 'modules', 'base');
  const byLabel = new Map(spec.labels.map((l, i) => [l, original[i]!]));
  let labels = [...spec.labels];
  if (!existsSync(root)) return [...original];
  const asm: AsmLists = { lists: new Map(), texts: new Map(), overrides: new Map() };
  for (const file of walk(root, '.patch.asm')) scanAsm(readFileSync(file, 'utf8'), asm);
  const list = asm.lists.get(spec.list);
  if (list) labels = list.op === '!' || list.op === '.replace' ? list.labels : [...labels, ...list.labels];
  return labels.map((label) => {
    const text = asm.overrides.get(label) ?? asm.texts.get(label) ?? byLabel.get(label);
    if (text === undefined) throw new Error(`Base template ${label} has no text`);
    return text;
  });
}

/** `scripts/chapterNN_ids.json` of the retranslation: string id → `Chapter N`. */
function readChapterIds(retranslation: string): Map<string, string> {
  const out = new Map<string, string>();
  const dir = path.join(retranslation, 'scripts');
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).sort()) {
    const m = /^chapter(\d+)_ids\.json$/.exec(f);
    if (!m) continue;
    for (const id of JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as string[]) {
      const key = normalizeKey(id);
      if (!out.has(key)) out.set(key, `Chapter ${Number(m[1])}`);
    }
  }
  return out;
}

export interface SheetRow {
  key: string;
  map?: string;
  jp?: string;
  en?: string;
  notes?: string;
  retranslation?: string;
}

/** Community spreadsheets (`string_tables/map_XXX.csv`, `import/*.csv`). */
export function readSheets(files: { file: string; map?: string }[]): SheetRow[] {
  const rows: SheetRow[] = [];
  for (const { file, map } of files) {
    const table = parseCsv(readFileSync(file, 'utf8'));
    const header = table[0];
    if (!header) continue;
    const col = (name: string) => header.findIndex((h) => h.trim().toLowerCase() === name.toLowerCase());
    const iAddr = col('Addr (US)');
    if (iAddr === -1) continue;
    const iJp = col('Raw (JP)');
    const iEn = col('English');
    const iNotes = col('Notes');
    const iRetr = col('Retranslation');
    const iMap = col('Map');
    for (const r of table.slice(1)) {
      const addr = (r[iAddr] ?? '').trim();
      if (!/^[0-9A-Fa-f]+$/.test(addr)) continue;
      const row: SheetRow = { key: normalizeKey(addr) };
      const m = iMap !== -1 ? (r[iMap] ?? '').trim() : map;
      if (m) row.map = m.toUpperCase();
      if (iJp !== -1 && r[iJp]) row.jp = r[iJp]!;
      if (iEn !== -1 && r[iEn]) row.en = r[iEn]!.replace(/\r?\n/g, ' ').trim();
      if (iNotes !== -1 && r[iNotes]) row.notes = r[iNotes]!.trim();
      if (iRetr !== -1 && r[iRetr]) row.retranslation = r[iRetr]!.trim();
      rows.push(row);
    }
  }
  return rows;
}

function sheetFiles(paths: SourcePaths): { file: string; map?: string }[] {
  const files: { file: string; map?: string }[] = [];
  const tables = path.join(paths.baserom, 'string_tables');
  if (existsSync(tables)) {
    for (const f of readdirSync(tables).sort()) {
      const m = /^map_([0-9A-Fa-f]+)\.csv$/.exec(f);
      if (m) files.push({ file: path.join(tables, f), map: m[1]!.toUpperCase() });
    }
  }
  const imports = path.join(paths.retranslation, 'import');
  if (existsSync(imports)) {
    for (const f of readdirSync(imports).sort()) if (f.endsWith('.csv')) files.push({ file: path.join(imports, f) });
  }
  return files;
}

const codeTable = buildCodeTable(robotrekSettings.codes);

export function kindOf(raw: string, type: StringType = 'string'): StringKind {
  const tokens = parse(raw);
  // Pure script strings (no visible text, no variable) cannot be translated.
  if (!isTranslatable(tokens, codeTable)) return 'system';
  // Console text is menus and status screens.
  if (type === 'console') return 'menu';
  const codes = tokens.filter((t) => t.t === 'code').map((t) => (t.t === 'code' ? t.name : ''));
  if (codes.some((c) => c === 'POS' || c === 'BOX' || c === 'TBL' || c === 'STR')) return 'menu';
  const visible = tokens.map((t) => (t.t === 'text' ? t.v : '')).join('').trim();
  const hasDialogHeader = codes.some((c) => ['DEF', 'DF2', 'DFT', 'DF4', 'DF5', 'TPL'].includes(c));
  if (!hasDialogHeader && visible.length > 0 && visible.length <= 14 && !codes.includes('N')) return 'name';
  return 'dialog';
}

export interface BuiltCatalog {
  strings: CatalogString[];
  scenes: string[];
  chapters: string[];
  missing: { base: string[]; sheets: number };
}

export function buildCatalogStrings(paths: SourcePaths): BuiltCatalog {
  const extracted = readExtracted(paths.baserom);
  const japanese = readJapanese(paths.baserom);
  const retranslated = new Map(readRetranslation(paths.retranslation).map((r) => [r.key, r]));
  const sheets = new Map<string, SheetRow>();
  for (const row of readSheets(sheetFiles(paths))) {
    const prev = sheets.get(row.key);
    // Prefer rows that carry the most information; later files (import/) fill gaps.
    sheets.set(row.key, { ...prev, ...Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined && v !== '')) } as SheetRow);
  }

  const chapterIds = readChapterIds(paths.retranslation);
  // Template strings live in their own per-language list, not in the catalog.
  const templateSkip = new Set(robotrekSettings.templates ? templateKeys(robotrekSettings.templates) : []);

  const seen = new Set<string>();
  const strings: CatalogString[] = [];
  const missingBase: string[] = [];
  for (const e of extracted.sort((a, b) => a.key.localeCompare(b.key))) {
    if (seen.has(e.key)) throw new Error(`Duplicate string key ${e.key}`);
    seen.add(e.key);
    if (templateSkip.has(e.key)) continue;
    const sheet = sheets.get(e.key);
    const retr = retranslated.get(e.key);
    const chapter = retr?.chapter || chapterIds.get(e.key) || 'Unassigned';
    const s: CatalogString = {
      key: e.key,
      us: e.us,
      scene: e.scene,
      chapter,
      actor: e.actor,
      kind: kindOf(e.us, e.type),
    };
    if (e.type !== 'string') s.type = e.type;
    if (e.area) s.area = e.area;
    const jp = japanese.get(e.key) ?? sheet?.jp;
    if (jp) s.jp = jp;
    if (sheet?.en) s.en = sheet.en;
    if (sheet?.notes) s.notes = sheet.notes;
    if (sheet?.map) s.map = sheet.map;
    if (retr) s.base = retr.text;
    strings.push(s);
  }
  for (const key of retranslated.keys()) if (!seen.has(key)) missingBase.push(key);

  const scenes = [...new Set(strings.map((s) => s.scene))].sort();
  const chapters = [...new Set(strings.map((s) => s.chapter))].sort((a, b) => {
    if (a === 'Unassigned') return 1;
    if (b === 'Unassigned') return -1;
    return a.localeCompare(b, undefined, { numeric: true });
  });
  return { strings, scenes, chapters, missing: { base: missingBase, sheets: sheets.size } };
}
