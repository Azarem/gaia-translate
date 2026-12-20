import {
  buildCodeTable,
  buildLocks,
  headerOf,
  isTranslatable,
  lineWidth,
  lockedHeader,
  lockedStructure,
  paginate,
  parse,
  terminatorOf,
  variablesOf,
  type CodeTable,
  type Token,
} from './codec.ts';
import type { BoxGeometry, GameSettings, StringType } from './types.ts';

export type IssueSeverity = 'error' | 'warning';

export interface Issue {
  severity: IssueSeverity;
  /** Stable machine id (also used as i18n key). */
  id:
    | 'empty'
    | 'too-long'
    | 'bad-char'
    | 'backtick'
    | 'tilde'
    | 'bracket'
    | 'unknown-code'
    | 'header-changed'
    | 'terminator-changed'
    | 'codes-changed'
    | 'not-translatable'
    | 'variable-dropped'
    | 'palette-unbalanced'
    | 'line-too-wide'
    | 'too-many-lines';
  message: string;
  /** Offending glyphs or codes, when applicable. */
  detail?: string;
}

export interface ValidateOptions {
  settings: GameSettings;
  /** Original game text (US raw) the variant replaces; defines the locked code skeleton. */
  reference?: string;
  /** Pre-built code table (optional optimisation for bulk validation). */
  table?: CodeTable;
  /** Text encoding of the string; defaults to `string`. */
  type?: StringType;
}

export function hasErrors(issues: readonly Issue[]): boolean {
  return issues.some((i) => i.severity === 'error');
}

/**
 * Settings that apply to one string type: console strings use the console glyphs. Everything else (codes, locks,
 * limits) is shared.
 */
export function settingsFor(settings: GameSettings, type: StringType | undefined): GameSettings {
  if (type !== 'console' || !settings.console) return settings;
  return { ...settings, charset: settings.console.charset, box: { default: settings.console.box } };
}

/**
 * Text area of a console window from its `[BOX:cols,rows,position]` code (hex). Console text lines are two tiles
 * apart, so `rows` tiles hold about half as many lines.
 */
function consoleBox(tokens: readonly Token[]): BoxGeometry | undefined {
  for (const tok of tokens) {
    if (tok.t !== 'code' || tok.name !== 'BOX' || !tok.arg) continue;
    const [cols, rows] = tok.arg.split(',').map((v) => Number.parseInt(v, 16));
    if (!cols || !rows) continue;
    return { cols, rows: Math.max(1, Math.ceil((rows - 1) / 2)) };
  }
  return undefined;
}

/** The box a string is laid out in: its dialogue window, or for console strings its own `[BOX]`. */
export function boxFor(tokens: readonly Token[], settings: GameSettings, table: CodeTable, type?: StringType): BoxGeometry {
  if (type === 'console') return consoleBox(tokens) ?? settings.console?.box ?? settings.box.default;
  const header = headerOf(tokens, table);
  for (const h of header) {
    const name = h.split(':')[0]!;
    const geo = settings.box.byHeader?.[name];
    if (geo) return geo;
  }
  return settings.box.default;
}

export function validateVariant(raw: string, opts: ValidateOptions): Issue[] {
  const settings = settingsFor(opts.settings, opts.type);
  const table = opts.table ?? buildCodeTable(settings.codes);
  const issues: Issue[] = [];

  if (raw.trim() === '') {
    return [{ severity: 'error', id: 'empty', message: 'The translation is empty.' }];
  }
  if (raw.length > settings.maxLength) {
    issues.push({ severity: 'error', id: 'too-long', message: `Too long (${raw.length}/${settings.maxLength} characters).` });
  }
  if (raw.includes('`')) {
    issues.push({ severity: 'error', id: 'backtick', message: 'Backticks are not allowed.', detail: '`' });
  }
  if (opts.type === 'console' && raw.includes('~')) {
    issues.push({ severity: 'error', id: 'tilde', message: 'Tildes are not allowed in console text.', detail: '~' });
  }

  // Bracket balance: every `[` must close, no stray `]`.
  const stripped = raw.replace(/\[[^[\]]*\]/g, '');
  if (/[[\]]/.test(stripped)) {
    issues.push({ severity: 'error', id: 'bracket', message: 'Unbalanced [ ] brackets. Control codes look like [N] or [PAL:2].' });
  }

  const tokens = parse(raw);

  // Characters outside codes must be renderable by the game font.
  const allowed = new Set([...settings.charset]);
  const bad = new Set<string>();
  for (const tok of tokens) {
    if (tok.t !== 'text') continue;
    for (const ch of tok.v) if (!allowed.has(ch) && !bad.has(ch)) bad.add(ch);
  }
  if (bad.size > 0) {
    issues.push({
      severity: 'error',
      id: 'bad-char',
      message: `The game font has no glyph for: ${[...bad].join(' ')}`,
      detail: [...bad].join(''),
    });
  }

  // Unknown control codes.
  const unknown = new Set<string>();
  for (const tok of tokens) if (tok.t === 'code' && !table.has(tok.name)) unknown.add(`[${tok.body}]`);
  if (unknown.size > 0) {
    issues.push({ severity: 'error', id: 'unknown-code', message: `Unknown control code: ${[...unknown].join(' ')}`, detail: [...unknown].join(' ') });
  }

  // Palette codes must return to the default palette before the string ends.
  let palette = 0;
  for (const tok of tokens) if (tok.t === 'code' && tok.name === 'PAL') palette = tok.arg === '0' ? 0 : 1;
  if (palette !== 0) {
    issues.push({ severity: 'warning', id: 'palette-unbalanced', message: 'A colour ([PAL:n]) is never switched back with [PAL:0].' });
  }

  // Compare the locked engine codes against the original.
  if (opts.reference !== undefined) {
    const ref = parse(opts.reference);
    const locks = buildLocks(settings.lock);
    if (!isTranslatable(ref, table)) {
      return [{ severity: 'error', id: 'not-translatable', message: 'This string contains no text; it cannot be translated.' }];
    }
    const refHeader = lockedHeader(ref, table, locks);
    const newHeader = lockedHeader(tokens, table, locks);
    if (refHeader.frame !== newHeader.frame || refHeader.rest.join('') !== newHeader.rest.join('')) {
      const wanted = (refHeader.frame ? '[window frame]' : '') + refHeader.rest.map((h) => `[${h}]`).join('');
      issues.push({ severity: 'error', id: 'header-changed', message: `The leading window codes must be ${wanted || '(none)'}.`, detail: wanted });
    }
    const refEnd = terminatorOf(ref, table);
    const newEnd = terminatorOf(tokens, table);
    if (refEnd !== newEnd) {
      issues.push({ severity: 'error', id: 'terminator-changed', message: `The string must end with [${refEnd ?? 'nothing'}].`, detail: refEnd });
    }
    const refStruct = lockedStructure(ref, table, locks);
    const newStruct = lockedStructure(tokens, table, locks);
    const refVars = variablesOf(ref, table);
    const newVars = variablesOf(tokens, table);
    const invented = [...newVars].filter((v) => !refVars.has(v));
    if (refStruct.join('|') !== newStruct.join('|') || invented.length > 0) {
      issues.push({
        severity: 'error',
        id: 'codes-changed',
        message: 'Engine codes (jumps, tables, sound effects, ...) must be kept as in the original, and new variables cannot be invented.',
        detail: [...refStruct, ...invented].map((c) => `[${c}]`).join(''),
      });
    }
    const dropped = [...refVars].filter((v) => !newVars.has(v));
    if (dropped.length > 0) {
      issues.push({ severity: 'warning', id: 'variable-dropped', message: `Not used any more: ${dropped.map((v) => `[${v}]`).join(' ')}`, detail: dropped.join(' ') });
    }
  }

  // Layout warnings against the dialogue box.
  const box = boxFor(tokens, settings, table, opts.type);
  const pages = paginate(tokens, table);
  let wide = 0;
  let tall = 0;
  for (const page of pages) {
    if (page.lines.length > box.rows) tall++;
    for (const line of page.lines) if (lineWidth(line, table, settings.varWidth) > box.cols) wide++;
  }
  if (wide > 0) {
    issues.push({ severity: 'warning', id: 'line-too-wide', message: `${wide} line${wide === 1 ? '' : 's'} wider than the ${box.cols}-column box.` });
  }
  if (tall > 0) {
    issues.push({ severity: 'warning', id: 'too-many-lines', message: `${tall} page${tall === 1 ? '' : 's'} with more than ${box.rows} lines.` });
  }

  // Strings made only of control codes are suspicious for dialogue.
  if (!isTranslatable(tokens, table)) {
    issues.push({ severity: 'error', id: 'empty', message: 'The translation has no visible text.' });
  }

  return issues;
}

/** Longest template text (`[TPL:n]` entry). Mirrors `public.update_language_templates`. */
export const MAX_TEMPLATE_LENGTH = 200;

/**
 * Checks one template entry: the same glyph and code rules as dialogue, no box or reference checks (a template is a
 * fragment pasted into other strings), and it may be empty.
 */
export function validateTemplate(raw: string, settings: GameSettings, table?: CodeTable): Issue[] {
  if (raw === '') return [];
  const issues = validateVariant(raw, { settings, table }).filter((i) => i.id !== 'line-too-wide' && i.id !== 'too-many-lines' && i.id !== 'too-long');
  if (raw.length > MAX_TEMPLATE_LENGTH) issues.unshift({ severity: 'error', id: 'too-long', message: `Too long (${raw.length}/${MAX_TEMPLATE_LENGTH} characters).` });
  return issues;
}
