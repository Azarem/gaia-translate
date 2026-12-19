/**
 * Domain types shared between the web app, game adapters and Edge Functions.
 * NOTE: this package is also copied into supabase/functions/_shared (Deno), so all
 * relative imports use explicit `.ts` extensions and no Node-only APIs are used.
 */

/** Category of a control code inside a raw game string. Drives validation and preview layout. */
export type CodeCategory =
  | 'line' // [N] line break
  | 'page' // [FIN] page break (text continues after the key press)
  | 'end' // [END] [NXT] [TER] [JMP] [ESC]: terminates the string
  | 'header' // [DEF] [DF2] [TPL:n] ...: window/template selection; must match the reference
  | 'style' // [PAL:n] palette (colour) switch
  | 'timing' // [PAU:n] [DLY:n] [WAI]
  | 'var' // [NAM:n] [NUM:..] [DEC:..]: runtime substituted values
  | 'struct'; // anything else that changes engine behaviour and must be preserved verbatim

export interface CodeSpec {
  /** Upper-case code name as written between the brackets. */
  name: string;
  category: CodeCategory;
  /** True if the code takes an argument after `:`. */
  hasArg?: boolean;
  /** Human readable description, shown in the editor toolbar. */
  description?: string;
  /** Show in the editor toolbar for quick insertion. */
  insertable?: boolean;
  /** Text inserted by the toolbar (defaults to `[NAME]`). */
  template?: string;
}

export interface BoxGeometry {
  /** Maximum number of glyph cells per line. */
  cols: number;
  /** Maximum number of lines per page. */
  rows: number;
}

/**
 * Which engine codes of the original string are locked. Everything of category `end` is locked exactly,
 * `struct` codes are locked by name (and arguments, except `freeArgs`), `var` codes may be dropped or repeated but
 * never invented, and the leading window frame may be swapped for another frame.
 */
export interface LockRules {
  /** Regular expression (whole-body match) of header codes that select the dialogue window frame. */
  frame: string;
  /** Struct codes whose arguments (position, size) a translator may change. */
  freeArgs: string[];
}

export interface GameSettings {
  /** Allowed glyphs for text (everything a translator may type outside of `[..]` codes). */
  charset: string;
  /** Per-header dialogue box geometry. `default` is used when no header-specific entry exists. */
  box: { default: BoxGeometry; byHeader?: Record<string, BoxGeometry> };
  codes: CodeSpec[];
  /** Width (in glyph cells) assumed for a runtime variable such as the hero name. */
  varWidth: Record<string, number>;
  /** Maximum raw length of one variant. */
  maxLength: number;
  /** What a translator may change among the engine codes of the original text. */
  lock: LockRules;
  /** Where the game's patch modules live in the game repository. */
  modulesPath: string;
  /** Repository (`owner/name`) that receives published bundles. */
  repo: string;
  /** `maintainer` can publish directly, `admin` requires approval by a global admin. */
  publishPolicy: 'maintainer' | 'admin';
}

export type StringKind = 'dialog' | 'name' | 'menu' | 'system';

export interface CatalogString {
  /** Stable key, uppercase hex address without prefix (`05A5B2`). */
  key: string;
  /** Original US raw text. */
  us: string;
  /** Original Japanese raw text, when available. */
  jp?: string;
  /** Plain English rendering of the US/JP text from the community spreadsheets (no codes). */
  en?: string;
  /** Current retranslation (base module) raw text, when the string has been retranslated. */
  base?: string;
  /** Free notes from the spreadsheets. */
  notes?: string;
  scene: string;
  area?: string;
  chapter: string;
  map?: string;
  actor: string;
  kind: StringKind;
}

export interface CatalogIndex {
  game: string;
  version: string;
  count: number;
  scenes: string[];
  chapters: string[];
  settings: GameSettings;
  /** Hashed file name of the strings payload, relative to the catalog directory. */
  stringsFile: string;
}

export type VariantStatus = 'active' | 'hidden' | 'deleted';
export type SelectionMode = 'auto' | 'manual' | 'locked';
export type StringStatus = 'untranslated' | 'proposed' | 'selected' | 'locked';

export interface SelectionPolicy {
  mode: 'auto' | 'manual';
  /** Minimum net votes the leading variant needs before it is auto-selected. */
  minNet: number;
  /** Minimum Wilson-score lead over the runner-up before auto-selecting. */
  margin: number;
}

export const DEFAULT_SELECTION_POLICY: SelectionPolicy = { mode: 'auto', minNet: 3, margin: 0.05 };

export interface VariantLike {
  id: string;
  up: number;
  down: number;
  wilson: number;
  createdAt: string;
  status: VariantStatus;
}
