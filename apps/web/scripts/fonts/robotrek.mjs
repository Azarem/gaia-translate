/**
 * Builds the four Robotrek webfonts from the glyph sheets in src/fonts/robotrek/sheets:
 *
 *   na-dialog.otf   North American `String` text      (na/dialog.png, 8×16 cells)
 *   na-console.otf  North American `ConsoleString`    (na/console.png, 8×8 tiles)
 *   jp-dialog.otf   Japanese `String` text            (jp/hiragana.png, jp/katakana.png, jp/kanji1-3.png, 16×16 cells)
 *   jp-console.otf  Japanese `ConsoleString`          (jp/console.png, 8×8 tiles)
 *
 * The character of every cell comes from `us/stringTypes.json` and `jp/stringTypes.json` in gaia-robotrek-baserom
 * (a sibling checkout, or the folder named by ROBOTREK_BASEROM), so a mapping fixed there is picked up by rebuilding.
 *
 * Dialog sheets: white is the letter (follows CSS `color`), rgb(74,74,107) is the highlight (a fixed COLR layer).
 * Console sheets are indexed: palette index 1 is the letter, everything else is background. The page paints the
 * sheet's two colors, so the font itself is one flat color.
 *
 * Console text sits in the lower 8 pixels of a 16-pixel line. Japanese console text marks voiced kana with a separate
 * byte (0x82 dakuten, 0x83 handakuten) whose tile is drawn in the row above; the extraction composes those into
 * が, パ, ..., so the font draws each composed kana as its base tile with the mark tile above it.
 *
 * Run: npm run fonts:build --workspace @gaia-translate/web
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFont, cell, EM_PX, inkCount, place, readSheet } from './pixel-font.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, '../..');
const fontsDir = path.join(web, 'src/fonts/robotrek');
const sheets = path.join(fontsDir, 'sheets');
const baserom = process.env.ROBOTREK_BASEROM ?? path.resolve(web, '../../../gaia-robotrek-baserom');
const settingsFile = path.resolve(web, '../../packages/shared/src/games/robotrek.ts');

/** rgb(74,74,107): the dialog highlight. */
const HIGHLIGHT = [74, 74, 107];

function stringTypes(region) {
  const file = path.join(baserom, region, 'stringTypes.json');
  if (!existsSync(file)) throw new Error(`Missing ${file}. Check out gaia-robotrek-baserom next to gaia-translate or set ROBOTREK_BASEROM.`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

const dialogTone = ({ r, g, b, a }) => {
  if (a <= 128) return 0;
  const lum = (r + g + b) / 3;
  return lum > 200 ? 2 : lum > 40 ? 1 : 0;
};
const consoleTone = ({ index }) => (index === 1 ? 2 : 0);

/** Console tile `n` as a glyph: the tile in the lower half of the line, or `top` for a mark drawn in the row above. */
function consoleGlyph(sheet, n, top = 8) {
  return place(cell(sheet, n, 8, 8, consoleTone).body, 8, EM_PX, top);
}

const hex = (n) => n.toString(16).toUpperCase().padStart(2, '0');

/**
 * Glyphs of `map` (one entry per cell; `null` for none). Entry `i` is drawn by `draw(firstCell + i)` and is labelled
 * `${label} ${firstLabel + i}` in hex, for messages.
 */
function mapped(map, { firstCell = 0, firstLabel = firstCell, label }, draw) {
  const out = [];
  map.forEach((text, i) => {
    if (text === null || text === undefined || text === '') return;
    out.push({ text, byte: firstLabel + i, source: `${label} ${hex(firstLabel + i)}`, ...draw(firstCell + i) });
  });
  return out;
}

function naDialog(us) {
  const sheet = readSheet(path.join(sheets, 'na/dialog.png'));
  const layer = us.String.layers[0];
  return mapped(layer.map, { firstLabel: layer.base, label: 'us String byte' }, (n) => cell(sheet, n, 8, 16, dialogTone));
}

function consoleGlyphs(types, region) {
  const sheet = readSheet(path.join(sheets, `${region}/console.png`));
  const glyphs = [];
  for (const layer of types.ConsoleString.layers) {
    glyphs.push(...mapped(layer.map, { firstCell: layer.base, label: `${region === 'na' ? 'us' : 'jp'} ConsoleString byte` }, (n) => ({ body: consoleGlyph(sheet, n) })));
  }
  const byText = new Map(glyphs.map((g) => [g.text, g]));
  for (const [key, table] of Object.entries(types.ConsoleString.modifiers ?? {})) {
    const byte = Number(key);
    const mark = consoleGlyph(sheet, byte, 0);
    // The mark on its own is drawn where the game puts it: in the row above.
    for (const g of glyphs) if (g.byte === byte) g.body = mark;
    for (const [base, composed] of Object.entries(table)) {
      const g = byText.get(base);
      if (!g) throw new Error(`${region} ConsoleString modifier ${hex(byte)}: ${base} is not in the map`);
      glyphs.push({ text: composed, source: `${g.source} + modifier ${hex(byte)}`, body: place(mark, 8, EM_PX, 0, 0, consoleGlyph(sheet, g.byte)) });
    }
  }
  return glyphs;
}

function jpDialog(jp) {
  const glyphs = [];
  const sheetFor = { 213: 'hiragana', 212: 'katakana' };
  for (const layer of jp.String.layers) {
    const name = sheetFor[layer.on];
    if (!name) throw new Error(`No sheet for the JP String layer switched on by ${layer.on}`);
    const sheet = readSheet(path.join(sheets, `jp/${name}.png`));
    glyphs.push(...mapped(layer.map, { label: `jp ${name} cell` }, (n) => cell(sheet, n, 16, 16, dialogTone)));
  }
  const dictionaries = Object.entries(jp.String.dictionaries ?? {}).filter(([name]) => /^K\d$/.test(name));
  for (const [name, dict] of dictionaries) {
    const sheet = readSheet(path.join(sheets, `jp/kanji${name.slice(1)}.png`));
    glyphs.push(...mapped(dict.entries, { label: `jp ${name} entry` }, (n) => cell(sheet, n, 16, 16, dialogTone)));
  }
  return glyphs;
}

/** `charset` and `consoleCharset` of packages/shared/src/games/robotrek.ts. */
function settingsCharset(name) {
  const src = readFileSync(settingsFile, 'utf8');
  const start = src.indexOf(`const ${name} =`);
  if (start === -1) return undefined;
  // Each constant ends at the first blank line after it (the strings themselves contain semicolons).
  const end = src.indexOf('\n\n', start);
  return [...src.slice(start, end).matchAll(/'((?:\\'|[^'])*)'/g)].map((m) => m[1].replace(/\\'/g, "'")).join('');
}

function checkCharset(name, glyphs) {
  const charset = settingsCharset(name);
  if (charset === undefined) return;
  const mapped = new Set(glyphs.map((g) => g.text));
  const drawn = new Set(glyphs.filter((g) => inkCount(g.body) > 0).map((g) => g.text));
  const missing = [...charset].filter((ch) => !mapped.has(ch));
  if (missing.length) throw new Error(`${name} in robotrek.ts has characters missing from the map: ${missing.join(' ')}`);
  const empty = [...charset].filter((ch) => ch !== ' ' && !drawn.has(ch));
  if (empty.length) console.warn(`  ${name} in robotrek.ts allows characters whose cell is blank: ${empty.join(' ')}`);
}

const us = stringTypes('us');
const jp = stringTypes('jp');

const fonts = [
  { file: 'na-dialog.otf', family: 'Robotrek NA Dialog', glyphs: naDialog(us), placeholderAdvance: 8, charset: 'charset' },
  { file: 'na-console.otf', family: 'Robotrek NA Console', glyphs: consoleGlyphs(us, 'na'), placeholderAdvance: 8, charset: 'consoleCharset' },
  { file: 'jp-dialog.otf', family: 'Robotrek JP Dialog', glyphs: jpDialog(jp), placeholderAdvance: 16 },
  { file: 'jp-console.otf', family: 'Robotrek JP Console', glyphs: consoleGlyphs(jp, 'jp'), placeholderAdvance: 8 },
];

for (const f of fonts) {
  if (f.charset) checkCharset(f.charset, f.glyphs);
  const { bytes, conflicts, count, ligatures } = buildFont({ familyName: f.family, glyphs: f.glyphs, highlight: HIGHLIGHT, placeholderAdvance: f.placeholderAdvance });
  writeFileSync(path.join(fontsDir, f.file), bytes);
  console.log(`${f.file}: ${count} characters, ${bytes.length} bytes${ligatures.length ? `, ligatures ${ligatures.map((l) => JSON.stringify(l)).join(' ')}` : ''}`);
  for (const c of conflicts) {
    console.warn(`  ${JSON.stringify(c.text)} is drawn differently by ${c.kept} (kept) and ${c.dropped}`);
  }
}
