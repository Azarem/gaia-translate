import type { CodeSpec, GameSettings } from '../types.ts';

/**
 * Control codes of the Robotrek (USA) string type (`us/stringTypes.json` in gaia-robotrek-baserom).
 * Categories drive validation: `header`, `end`, `struct` and `var` codes are locked to the original.
 */
const codes: CodeSpec[] = [
  { name: 'N', category: 'line', description: 'New line', insertable: true },
  { name: 'FIN', category: 'page', description: 'Wait for a key press, then clear the box (new page)', insertable: true },
  { name: 'END', category: 'end', description: 'End of text' },
  { name: 'NXT', category: 'end', description: 'End of text, next dialogue follows' },
  { name: 'TER', category: 'end', description: 'Terminator' },
  { name: 'ESC', category: 'end', description: 'Escape' },
  { name: 'JMP', category: 'end', hasArg: true, description: 'Continue with another string' },
  { name: 'DEF', category: 'header', description: 'Default dialogue window' },
  { name: 'DF2', category: 'header', description: 'Dialogue window 2' },
  { name: 'DFT', category: 'header', description: 'Dialogue window (title)' },
  { name: 'DF4', category: 'header', description: 'Dialogue window 4' },
  { name: 'DF5', category: 'header', description: 'Dialogue window 5' },
  { name: 'TPL', category: 'header', hasArg: true, description: 'Speaker template (portrait/window)' },
  { name: 'PAL', category: 'style', hasArg: true, description: 'Switch text palette: 0 normal, 2 yellow, 3 pink', insertable: true, template: '[PAL:2]' },
  { name: 'PAU', category: 'timing', hasArg: true, description: 'Pause (frames, hex)', insertable: true, template: '[PAU:1E]' },
  { name: 'DLY', category: 'timing', hasArg: true, description: 'Text speed' },
  { name: 'WAI', category: 'timing', description: 'Wait for a key press' },
  { name: 'NAM', category: 'var', hasArg: true, description: 'Hero name', insertable: true, template: '[NAM:0]' },
  { name: 'NUM', category: 'var', hasArg: true, description: 'Number' },
  { name: 'DEC', category: 'var', hasArg: true, description: 'Decimal number' },
  { name: 'POS', category: 'struct', hasArg: true },
  { name: 'BOX', category: 'struct', hasArg: true },
  { name: 'TBL', category: 'struct', hasArg: true },
  { name: 'STR', category: 'struct', hasArg: true },
  { name: 'SFX', category: 'struct', hasArg: true },
  { name: 'CLR', category: 'struct' },
  { name: 'DES', category: 'struct' },
  { name: 'PGE', category: 'struct' },
  { name: 'CA', category: 'struct' },
  { name: 'CB', category: 'struct' },
  { name: 'SKP', category: 'struct', hasArg: true },
  { name: 'KNA', category: 'struct' },
  { name: 'HGA', category: 'struct' },
  { name: 'DD', category: 'struct' },
  // Inline button glyph ([E2:4000] = the Y button): wording decides whether a sentence names a button, so it is free.
  { name: 'E2', category: 'style', hasArg: true, description: 'Button icon' },
  { name: 'DIC', category: 'struct', hasArg: true },
  // Console string commands (`ConsoleString.commands`): fills and window borders.
  { name: 'FIL', category: 'struct', hasArg: true },
  { name: 'BOR', category: 'struct', hasArg: true },
  { name: '0A', category: 'struct', hasArg: true },
  { name: '0C', category: 'struct' },
  { name: '0E', category: 'struct' },
  { name: '', category: 'struct', hasArg: true, description: 'Engine marker' },
];

/** Every drawn glyph of the US font layer (`String.layers[0].map` in stringTypes.json), including accents. */
const charset =
  ' !"#$%&►()*+,-./0123456789:;‟=”?ABCDEFGHIJKLMNOPQRSTUVWXYZ“§█\'abcdefghijklmnopqrstuvwxyz' +
  'ÇüéâäàåçêëèïîìÄÀÉôöòûùÿÖÜáíóúß→←↑↓『』×‥、。·「」━〝〟';

/** Every glyph of the US console font (`ConsoleString.layers` in stringTypes.json), one code point each. */
const consoleCharset =
  ' !◣◤ҎՑ&Ԙ()*+,-./0123456789:;┏━┛?►ABCDEFGHIJKLMNOPQRSTUVWXYZՖ、。▼█\'abcdefghijklmnopqrstuvwxyz▸├┬┤·' +
  'ⅠⅡⅢⅣⅤⅥⅦⅧⅨℇ℞⅁℈ℳ⅄☻';

export const robotrekSettings: GameSettings = {
  charset,
  // A console window without its own [BOX] code is assumed to span the 32-tile screen.
  console: { charset: consoleCharset, box: { cols: 32, rows: 13 } },
  // Byte 22 (") draws the same opening quote as “; typing it in the editor writes “ so quotes read “ ... ”.
  typing: { '"': '“' },
  // Derived from the original US text with `games/robotrek/scripts/analyze.ts`:
  // [DEF] boxes never exceed 26 columns x 4 rows; [DF2]/[DFT]/[DF4]/[DF5] boxes reach 27 columns.
  box: {
    default: { cols: 28, rows: 4 },
    byHeader: {
      DF2: { cols: 28, rows: 4 },
      DFT: { cols: 28, rows: 4 },
      DF4: { cols: 28, rows: 4 },
      DF5: { cols: 28, rows: 4 },
    },
  },
  codes,
  varWidth: { NAM: 6, NUM: 3, DEC: 3 },
  // [TPL:n] reads entry n of string_list_08D86E (the Japanese ROM: string_list_06F318). Base adds box templates from 1E.
  templates: {
    block: 'chunk_08D15C',
    list: 'string_list_08D86E',
    labels: [
      'string_08D8AA', 'string_08D8B5', 'string_08D8C2', 'string_08D8D2', 'string_08D8E0', 'string_08D8EB',
      'string_08D8FA', 'string_08D909', 'string_08D914', 'string_08D922', 'string_08D92E', 'string_08D93E',
      'string_08D949', 'string_08D958', 'string_08D965', 'string_08D970', 'string_08D97D', 'string_08D989',
      'string_08D994', 'string_08D9A1', 'string_08D9AC', 'string_08D9BF', 'string_08D9CB', 'string_08D9D6',
      'string_08D9E8', 'string_08D9F6', 'string_08DA02', 'string_08DA08', 'string_08DA1A', 'string_08DA20',
    ],
    file: 'templates.patch.asm',
    jpList: 'string_list_06F318',
  },
  maxLength: 1500,
  // Retranslations swap [DEF] for a wider frame such as [TPL:27]; speaker templates ([TPL:2], [TPL:B]) stay locked.
  lock: { frame: '^(DEF|DF2|DFT|DF4|DF5|TPL:2[0-9A-F])$', freeArgs: ['BOX', 'POS'] },
  modulesPath: 'modules',
  repo: 'Azarem/RobotrekRetranslated',
  publishPolicy: 'maintainer',
};
