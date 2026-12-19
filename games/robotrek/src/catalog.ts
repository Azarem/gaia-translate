import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { buildCodeTable, isTranslatable, parse } from '../../../packages/shared/src/codec.ts';
import { robotrekSettings } from '../../../packages/shared/src/games/robotrek.ts';
import type { CatalogString, StringKind } from '../../../packages/shared/src/types.ts';
import { parseCsv } from './csv.ts';

export interface SourcePaths {
  /** Checkout of `gaia-robotrek-baserom` (needs `extracted/`, optionally `string_tables/`). */
  baserom: string;
  /** Checkout of `RobotrekRetranslated` (needs `modules/base`, optionally `scripts/chapter*_ids.json`). */
  retranslation: string;
}

const STRING_LINE = /^\s*string_([0-9A-Fa-f]+)(!?)\s+`([^`]*)`\s*$/;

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
        const m = STRING_LINE.exec(line);
        if (m) byJpAddress.set(normalizeKey(m[1]!), m[3]!);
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
      const m = STRING_LINE.exec(line);
      if (!m) continue;
      const entry: ExtractedString = { key: normalizeKey(m[1]!), us: m[3]!, scene, actor };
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

/** Overrides (`string_XXXXXX! \`...\``) in the base module patches, joining `\` line continuations. */
export function readRetranslation(retranslation: string): RetranslatedString[] {
  const root = path.join(retranslation, 'modules', 'base');
  if (!existsSync(root)) return [];
  const out: RetranslatedString[] = [];
  for (const file of walk(root, '.patch.asm')) {
    const text = readFileSync(file, 'utf8').replace(/\\\r?\n/g, '');
    const chapterMatch = /chapter_(\d+)/i.exec(path.basename(file));
    const chapter = chapterMatch ? `Chapter ${Number(chapterMatch[1])}` : '';
    for (const line of text.split(/\r?\n/)) {
      const m = STRING_LINE.exec(line);
      if (!m || m[2] !== '!') continue;
      out.push({ key: normalizeKey(m[1]!), text: m[3]!, chapter, file: path.basename(file) });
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

export function kindOf(raw: string): StringKind {
  const tokens = parse(raw);
  // Pure script strings (no visible text, no variable) cannot be translated.
  if (!isTranslatable(tokens, codeTable)) return 'system';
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

  const idsFile = path.join(paths.retranslation, 'scripts', 'chapter01_ids.json');
  const chapter1 = new Set<string>(existsSync(idsFile) ? (JSON.parse(readFileSync(idsFile, 'utf8')) as string[]).map(normalizeKey) : []);

  const seen = new Set<string>();
  const strings: CatalogString[] = [];
  const missingBase: string[] = [];
  for (const e of extracted.sort((a, b) => a.key.localeCompare(b.key))) {
    if (seen.has(e.key)) throw new Error(`Duplicate string key ${e.key}`);
    seen.add(e.key);
    const sheet = sheets.get(e.key);
    const retr = retranslated.get(e.key);
    const chapter = retr?.chapter || (chapter1.has(e.key) ? 'Chapter 1' : 'Unassigned');
    const s: CatalogString = {
      key: e.key,
      us: e.us,
      scene: e.scene,
      chapter,
      actor: e.actor,
      kind: kindOf(e.us),
    };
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
