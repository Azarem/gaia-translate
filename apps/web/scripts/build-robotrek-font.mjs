/**
 * Build the Robotrek dialogue webfont from the 1:1 glyph sheet.
 *
 * The sheet is 128×160: 16 columns × 10 rows of 8×16 cells, in the same order as
 * `String.layers[0].map` in gaia-robotrek-baserom/us/stringTypes.json. Each cell
 * becomes one monospace glyph (advance = 8 font-pixels). At `font-size: 16px`
 * one font pixel is one CSS pixel.
 *
 * White pixels are the letter and follow CSS `color`. Gray pixels (165,165,165)
 * are the highlight, kept with a COLR/CPAL layer so they do not paint as white.
 *
 * Run: npm run font:build --workspace @gaia-translate/web
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import opentype from 'opentype.js';

const { Font, Glyph, Path, parse } = opentype;

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sheetPath = join(root, 'src/fonts/robotrek-chr.png');
const outPath = join(root, 'src/fonts/robotrek.otf');
const charsetPath = join(root, '../../packages/shared/src/games/robotrek.ts');

const COLS = 16;
const CELL_W = 8;
const CELL_H = 16;
const SCALE = 64;
const ADVANCE = CELL_W * SCALE;
const UNITS_PER_EM = CELL_H * SCALE;
/** CPAL color record, BGRA. The sheet's highlight is rgb(165,165,165). */
const HIGHLIGHT = 0xa5a5a5ff;

/** String.layers[0].map. Two entries are multi-codepoint labels with no site character. */
const MAP = [
  ' ', '!', '̏ʺ', '#', '$', '%', '&', '►', '(', ')', '*', '+', ',', '-', '.', '/',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', ':', ';', '‟', '=', 'ˮ', '?',
  ' ', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O',
  'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', '"', '§', 'ˮ', ' ', '█',
  "'", 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o',
  'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z', ' ', '…', ' ', ' ', ' ',
  'Ç', 'ü', 'é', 'â', 'ä', 'à', 'å', 'ç', 'ê', 'ë', 'è', 'ï', 'î', 'ì', 'Ä', 'À',
  'É', ' ', ' ', 'ô', 'ö', 'ò', 'û', 'ù', 'ÿ', 'Ö', 'Ü', ' ', ' ', ' ', ' ', ' ',
  'á', 'í', 'ó', 'ú', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', ' ', 'β',
  '→', '←', '↑', '↓', '╔', '╝', '╳', '¨', 'ˎ', '̥˳', '·', '┌', '┘', '━', '“', '”',
];

function decodePng(buf) {
  let o = 8;
  const chunks = [];
  let w = 0;
  let h = 0;
  let color = 0;
  while (o < buf.length) {
    const len = buf.readUInt32BE(o);
    o += 4;
    const type = buf.subarray(o, o + 4).toString('ascii');
    o += 4;
    const data = buf.subarray(o, o + len);
    o += len + 4;
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      color = data[9];
    } else if (type === 'IDAT') chunks.push(data);
    else if (type === 'IEND') break;
  }
  if (color !== 6) throw new Error(`Expected an RGBA PNG, got color type ${color}`);
  const raw = inflateSync(Buffer.concat(chunks));
  const bpp = 4;
  const stride = w * bpp;
  const rows = [];
  let p = 0;
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[p++];
    const row = Buffer.alloc(stride);
    const src = raw.subarray(p, p + stride);
    p += stride;
    for (let i = 0; i < stride; i++) {
      const x = src[i];
      const a = i >= bpp ? row[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = x;
      if (filter === 1) v = (x + a) & 255;
      else if (filter === 2) v = (x + b) & 255;
      else if (filter === 3) v = (x + Math.floor((a + b) / 2)) & 255;
      else if (filter === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a);
        const pb = Math.abs(pp - b);
        const pc = Math.abs(pp - c);
        const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        v = (x + pr) & 255;
      }
      row[i] = v;
    }
    rows.push(row);
    prev = row;
  }
  const ink = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = x * bpp;
      const lum = (rows[y][i] + rows[y][i + 1] + rows[y][i + 2]) / 3;
      const alpha = rows[y][i + 3];
      // 2 = letter (white), 1 = highlight (gray). Anything darker is the background.
      ink[y * w + x] = alpha > 128 && lum > 210 ? 2 : alpha > 128 && lum > 80 ? 1 : 0;
    }
  }
  return { w, h, ink };
}

function cellPlanes(ink, sheetW, index) {
  const col = index % COLS;
  const row = Math.floor(index / COLS);
  const body = [];
  const highlight = [];
  for (let y = 0; y < CELL_H; y++) {
    const bodyLine = [];
    const highlightLine = [];
    for (let x = 0; x < CELL_W; x++) {
      const tone = ink[(row * CELL_H + y) * sheetW + col * CELL_W + x];
      bodyLine.push(tone === 2 ? 1 : 0);
      highlightLine.push(tone === 1 ? 1 : 0);
    }
    body.push(bodyLine);
    highlight.push(highlightLine);
  }
  return { body, highlight };
}

function inkCount(bits) {
  let n = 0;
  for (const row of bits) for (const px of row) n += px;
  return n;
}

function sameBits(a, b) {
  for (let y = 0; y < CELL_H; y++) for (let x = 0; x < CELL_W; x++) if (a[y][x] !== b[y][x]) return false;
  return true;
}

/** Solid rectangles covering the lit pixels. One contour per rectangle. */
function rectangles(bits) {
  const used = bits.map((row) => row.map(() => false));
  const rects = [];
  for (let y = 0; y < CELL_H; y++) {
    for (let x = 0; x < CELL_W; x++) {
      if (!bits[y][x] || used[y][x]) continue;
      let w = 1;
      while (x + w < CELL_W && bits[y][x + w] && !used[y][x + w]) w++;
      let h = 1;
      for (;;) {
        if (y + h >= CELL_H) break;
        let solid = true;
        for (let k = 0; k < w; k++) if (!bits[y + h][x + k] || used[y + h][x + k]) solid = false;
        if (!solid) break;
        h++;
      }
      for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) used[y + yy][x + xx] = true;
      rects.push({ x, y, w, h });
    }
  }
  return rects;
}

function pathFromBits(bits) {
  const path = new Path();
  for (const rect of rectangles(bits)) {
    const x = rect.x * SCALE;
    const y = (CELL_H - rect.y - rect.h) * SCALE;
    const w = rect.w * SCALE;
    const h = rect.h * SCALE;
    path.moveTo(x, y);
    path.lineTo(x + w, y);
    path.lineTo(x + w, y + h);
    path.lineTo(x, y + h);
    path.close();
  }
  return path;
}

function placeholderBits() {
  const bits = Array.from({ length: CELL_H }, () => Array(CELL_W).fill(0));
  for (let y = 2; y <= 13; y++) {
    for (let x = 1; x <= 6; x++) if ((x + y) % 2 === 0) bits[y][x] = 1;
  }
  return bits;
}

function glyphFor(name, unicode, unicodes, bits) {
  const glyph = {
    name,
    advanceWidth: ADVANCE,
    leftSideBearing: 0,
    path: pathFromBits(bits),
  };
  if (unicode !== undefined) {
    glyph.unicode = unicode;
    glyph.unicodes = unicodes;
  }
  return new Glyph(glyph);
}

function crosses(x1, y1, x2, y2, x, y) {
  if (y1 > y === y2 > y) return 0;
  const xInt = x1 + ((y - y1) * (x2 - x1)) / (y2 - y1);
  return xInt > x ? 1 : 0;
}

function covers(commands, x, y) {
  let n = 0;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  for (const cmd of commands) {
    if (cmd.type === 'M') {
      cx = cmd.x;
      cy = cmd.y;
      sx = cx;
      sy = cy;
    } else if (cmd.type === 'L') {
      n += crosses(cx, cy, cmd.x, cmd.y, x, y);
      cx = cmd.x;
      cy = cmd.y;
    } else if (cmd.type === 'Z') {
      n += crosses(cx, cy, sx, sy, x, y);
      cx = sx;
      cy = sy;
    } else {
      throw new Error(`Unexpected path command ${cmd.type}`);
    }
  }
  return n % 2 === 1;
}

const { w, h, ink } = decodePng(readFileSync(sheetPath));
if (w !== COLS * CELL_W || h !== MAP.length / COLS * CELL_H) {
  throw new Error(`Sheet is ${w}×${h}, expected ${COLS * CELL_W}×${(MAP.length / COLS) * CELL_H}`);
}

const chosen = new Map();
for (let i = 0; i < MAP.length; i++) {
  const label = MAP[i];
  const chars = [...label];
  if (chars.length !== 1) {
    console.log(`skip cell ${i} (${JSON.stringify(label)}): no single codepoint`);
    continue;
  }
  const cp = chars[0].codePointAt(0);
  const planes = cellPlanes(ink, w, i);
  const prev = chosen.get(cp);
  const inked = inkCount(planes.body) + inkCount(planes.highlight);
  if (!prev) {
    chosen.set(cp, { char: chars[0], ...planes, ink: inked });
    continue;
  }
  if (sameBits(prev.body, planes.body) && sameBits(prev.highlight, planes.highlight)) continue;
  if (prev.ink === 0 && inked > 0) {
    chosen.set(cp, { char: chars[0], ...planes, ink: inked });
    continue;
  }
  if (inked === 0) continue;
  throw new Error(`U+${cp.toString(16)} has two different drawings`);
}

const glyphs = [
  new Glyph({
    name: '.notdef',
    advanceWidth: ADVANCE,
    leftSideBearing: 0,
    path: new Path(),
  }),
];

const drawn = [];
const highlights = [];
for (const [cp, entry] of chosen) {
  const name = `uni${cp.toString(16).toUpperCase().padStart(4, '0')}`;
  const unicodes = cp === 0x20 ? [0x20, 0xa0] : [cp];
  const glyphID = glyphs.length;
  glyphs.push(glyphFor(name, unicodes[0], unicodes, entry.body));
  drawn.push({ cp, body: entry.body, highlight: entry.highlight, char: entry.char, glyphID });
  if (inkCount(entry.highlight) > 0) highlights.push({ name, glyphID, bits: entry.highlight });
}

glyphs.push(glyphFor('uni2592', 0x2592, [0x2592], placeholderBits()));

const layerRecords = [];
const baseGlyphRecords = [];
for (const entry of highlights) {
  const layerID = glyphs.length;
  glyphs.push(glyphFor(`${entry.name}.hi`, undefined, undefined, entry.bits));
  baseGlyphRecords.push({ glyphID: entry.glyphID, firstLayerIndex: layerRecords.length, numLayers: 2 });
  layerRecords.push({ glyphID: layerID, paletteIndex: 0 });
  layerRecords.push({ glyphID: entry.glyphID, paletteIndex: 0xffff });
}
baseGlyphRecords.sort((a, b) => a.glyphID - b.glyphID);

const font = new Font({
  familyName: 'Robotrek',
  styleName: 'Regular',
  unitsPerEm: UNITS_PER_EM,
  ascender: UNITS_PER_EM,
  descender: 0,
  weightClass: 400,
  createdTimestamp: Math.round(Date.UTC(2026, 11, 18) / 1000),
  glyphs,
  tables: {
    cpal: { version: 0, numPaletteEntries: 1, colorRecords: [HIGHLIGHT], colorRecordIndices: [0] },
    colr: { version: 0, baseGlyphRecords, layerRecords },
  },
});

const bytes = Buffer.from(font.toArrayBuffer());
writeFileSync(outPath, bytes);

function planeMatches(commands, bits, label, mismatches) {
  for (let y = 0; y < CELL_H; y++) {
    for (let x = 0; x < CELL_W; x++) {
      const on = covers(commands, (x + 0.5) * SCALE, (CELL_H - y - 0.5) * SCALE);
      if (on !== Boolean(bits[y][x])) mismatches.push(`${label} pixel ${x},${y}`);
    }
  }
}

const loaded = parse(bytes);
const mismatches = [];
const colr = loaded.tables.colr;
const byBase = new Map((colr?.baseGlyphRecords ?? []).map((record) => [record.glyphID, record]));
if (!colr) mismatches.push('missing COLR table');
if (byBase.size !== highlights.length) mismatches.push(`COLR covers ${byBase.size} glyphs, expected ${highlights.length}`);
for (const entry of drawn) {
  const glyph = loaded.charToGlyph(entry.char);
  if (glyph.name === '.notdef' || glyph.unicode !== entry.cp) {
    mismatches.push(`${entry.char} missing from cmap`);
    continue;
  }
  if (glyph.advanceWidth !== ADVANCE) mismatches.push(`${entry.char} advance ${glyph.advanceWidth}`);
  planeMatches(glyph.path.commands, entry.body, `${entry.char} body`, mismatches);
  const record = byBase.get(glyph.index);
  const hasHighlight = inkCount(entry.highlight) > 0;
  if (hasHighlight !== Boolean(record)) {
    mismatches.push(`${entry.char} highlight layer ${hasHighlight ? 'missing' : 'unexpected'}`);
    continue;
  }
  if (!record) continue;
  const layers = colr.layerRecords.slice(record.firstLayerIndex, record.firstLayerIndex + record.numLayers);
  if (layers[0]?.paletteIndex !== 0 || layers[1]?.paletteIndex !== 0xffff || layers[1]?.glyphID !== glyph.index) {
    mismatches.push(`${entry.char} layer order`);
    continue;
  }
  planeMatches(loaded.glyphs.get(layers[0].glyphID).path.commands, entry.highlight, `${entry.char} highlight`, mismatches);
}
if (loaded.charToGlyph('\u00a0').unicode !== 0x20) mismatches.push('nbsp is not the space glyph');
if (loaded.charToGlyph('\u2592').unicode !== 0x2592) mismatches.push('placeholder missing');

const charsetSrc = readFileSync(charsetPath, 'utf8');
const expr = charsetSrc.slice(charsetSrc.indexOf('const charset ='), charsetSrc.indexOf('export const robotrekSettings'));
const charset = [...expr.matchAll(/'((?:\\'|[^'])*)'/g)].map((m) => m[1].replace(/\\'/g, "'")).join('');
if ([...charset].length < 50) mismatches.push(`charset parse failed (${[...charset].length} chars)`);
for (const ch of charset) {
  if (ch === ' ') continue;
  const glyph = loaded.charToGlyph(ch);
  if (glyph.unicode !== ch.codePointAt(0)) mismatches.push(`charset ${JSON.stringify(ch)} has no glyph`);
}

if (mismatches.length) {
  console.error(mismatches.slice(0, 20).join('\n'));
  throw new Error(`${mismatches.length} font checks failed`);
}

console.log(`wrote ${outPath} (${bytes.length} bytes, ${drawn.length} glyphs, charset ${[...charset].length})`);
