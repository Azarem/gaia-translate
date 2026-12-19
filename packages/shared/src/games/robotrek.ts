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
  { name: '', category: 'struct', hasArg: true, description: 'Engine marker' },
];

/** Every glyph of the US font layer (`String.layers[0].map` in stringTypes.json), including accents. */
const charset =
  ' !#$%&►()*+,-./0123456789:;‟=ˮ?ABCDEFGHIJKLMNOPQRSTUVWXYZ"§█\'abcdefghijklmnopqrstuvwxyz…' +
  'ÇüéâäàåçêëèïîìÄÀÉôöòûùÿÖÜáíóúβ→←↑↓╔╝╳¨ˎ·┌┘━“”';

export const robotrekSettings: GameSettings = {
  charset,
  // Derived from the original US text with `games/robotrek/scripts/analyze.ts`:
  // [DEF] boxes never exceed 26 columns x 4 rows; [DF2]/[DFT]/[DF4]/[DF5] boxes reach 27 columns.
  box: {
    default: { cols: 27, rows: 4 },
    byHeader: {
      DF2: { cols: 27, rows: 4 },
      DFT: { cols: 27, rows: 4 },
      DF4: { cols: 27, rows: 4 },
      DF5: { cols: 27, rows: 4 },
    },
  },
  codes,
  varWidth: { NAM: 6, NUM: 3, DEC: 3 },
  maxLength: 1500,
  // Retranslations swap [DEF] for a wider frame such as [TPL:27]; speaker templates ([TPL:2], [TPL:B]) stay locked.
  lock: { frame: '^(DEF|DF2|DFT|DF4|DF5|TPL:2[0-9A-F])$', freeArgs: ['BOX', 'POS'] },
  modulesPath: 'modules',
  repo: 'Azarem/RobotrekRetranslated',
  publishPolicy: 'maintainer',
};
