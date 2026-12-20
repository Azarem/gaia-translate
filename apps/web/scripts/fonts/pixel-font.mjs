/**
 * Game-independent tools for turning pixel glyph sheets into monospace webfonts.
 *
 * A game's font script (for example `robotrek.mjs`) reads its sheets with `readSheet`, cuts cells out of them with
 * `cell`, pairs each cell with the text it stands for, and passes the glyphs to `buildFont`.
 *
 * Every font uses the same metrics: one em is 16 font pixels, so at `font-size: 16px` one font pixel is one CSS pixel.
 * A glyph is a bitmap `advance` pixels wide and 16 pixels tall, drawn from the top of the em box.
 *
 * Glyph planes:
 *   - `body` follows CSS `color`.
 *   - `highlight` (optional) keeps a fixed color through a COLR/CPAL layer painted under the body.
 */
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import opentype from 'opentype.js';

const { Font, Glyph, Path, parse } = opentype;

export const EM_PX = 16;
const SCALE = 64;
const UNITS_PER_EM = EM_PX * SCALE;

/** Decodes an 8-bit PNG (RGBA, RGB, gray or indexed) into RGBA pixels plus palette indexes for indexed sheets. */
export function readSheet(file) {
  const buf = readFileSync(file);
  let o = 8;
  const chunks = [];
  let w = 0;
  let h = 0;
  let depth = 0;
  let color = 0;
  let palette = null;
  let alpha = null;
  while (o < buf.length) {
    const len = buf.readUInt32BE(o);
    const type = buf.subarray(o + 4, o + 8).toString('ascii');
    const data = buf.subarray(o + 8, o + 8 + len);
    o += len + 12;
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      depth = data[8];
      color = data[9];
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') alpha = data;
    else if (type === 'IDAT') chunks.push(data);
    else if (type === 'IEND') break;
  }
  if (depth !== 8) throw new Error(`${file}: expected 8-bit samples, got ${depth}`);
  const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color];
  if (!bpp) throw new Error(`${file}: unsupported PNG color type ${color}`);
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = w * bpp;
  const rgba = Buffer.alloc(w * h * 4);
  const index = new Int16Array(w * h).fill(-1);
  let p = 0;
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[p++];
    const row = Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const x = raw[p + i];
      const a = i >= bpp ? row[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = x;
      if (filter === 1) v = x + a;
      else if (filter === 2) v = x + b;
      else if (filter === 3) v = x + ((a + b) >> 1);
      else if (filter === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a);
        const pb = Math.abs(pp - b);
        const pc = Math.abs(pp - c);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      row[i] = v & 255;
    }
    p += stride;
    prev = row;
    for (let x = 0; x < w; x++) {
      const q = (y * w + x) * 4;
      if (color === 6) row.copy(rgba, q, x * 4, x * 4 + 4);
      else if (color === 2) {
        row.copy(rgba, q, x * 3, x * 3 + 3);
        rgba[q + 3] = 255;
      } else if (color === 3) {
        const k = row[x];
        index[y * w + x] = k;
        palette.copy(rgba, q, k * 3, k * 3 + 3);
        rgba[q + 3] = alpha && k < alpha.length ? alpha[k] : 255;
      } else {
        rgba[q] = rgba[q + 1] = rgba[q + 2] = row[x * bpp];
        rgba[q + 3] = color === 4 ? row[x * 2 + 1] : 255;
      }
    }
  }
  return { file, w, h, rgba, index };
}

/**
 * Cuts cell `n` (row-major) out of a sheet. `classify(pixel)` returns 2 for the body, 1 for the highlight, 0 for the
 * background; `pixel` is `{ r, g, b, a, index }`. Returns `{ body, highlight }` bitmaps of `cellW` × `cellH`.
 */
export function cell(sheet, n, cellW, cellH, classify) {
  const cols = sheet.w / cellW;
  const x0 = (n % cols) * cellW;
  const y0 = Math.floor(n / cols) * cellH;
  if (y0 + cellH > sheet.h) throw new Error(`${sheet.file}: cell ${n} is outside the ${sheet.w}×${sheet.h} sheet`);
  const body = blank(cellW, cellH);
  const highlight = blank(cellW, cellH);
  for (let y = 0; y < cellH; y++) {
    for (let x = 0; x < cellW; x++) {
      const i = (y0 + y) * sheet.w + x0 + x;
      const q = i * 4;
      const tone = classify({ r: sheet.rgba[q], g: sheet.rgba[q + 1], b: sheet.rgba[q + 2], a: sheet.rgba[q + 3], index: sheet.index[i] });
      if (tone === 2) body[y][x] = 1;
      else if (tone === 1) highlight[y][x] = 1;
    }
  }
  return { body, highlight };
}

export function blank(w, h) {
  return Array.from({ length: h }, () => Array(w).fill(0));
}

/** Copies `src` into a new `w` × `h` bitmap at row `top`, column `left`, OR-ing over `onto` when given. */
export function place(src, w, h, top = 0, left = 0, onto) {
  const out = onto ? onto.map((row) => [...row]) : blank(w, h);
  for (let y = 0; y < src.length; y++) {
    for (let x = 0; x < src[y].length; x++) {
      if (src[y][x] && y + top < h && x + left < w) out[y + top][x + left] = 1;
    }
  }
  return out;
}

export function inkCount(bits) {
  let n = 0;
  for (const row of bits) for (const px of row) n += px;
  return n;
}

function sameBits(a, b) {
  if (a.length !== b.length) return false;
  for (let y = 0; y < a.length; y++) {
    if (a[y].length !== b[y].length) return false;
    for (let x = 0; x < a[y].length; x++) if (a[y][x] !== b[y][x]) return false;
  }
  return true;
}

/** Solid rectangles covering the lit pixels. One contour per rectangle. */
function rectangles(bits) {
  const h = bits.length;
  const w = h ? bits[0].length : 0;
  const used = bits.map((row) => row.map(() => false));
  const rects = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!bits[y][x] || used[y][x]) continue;
      let rw = 1;
      while (x + rw < w && bits[y][x + rw] && !used[y][x + rw]) rw++;
      let rh = 1;
      for (;;) {
        if (y + rh >= h) break;
        let solid = true;
        for (let k = 0; k < rw; k++) if (!bits[y + rh][x + k] || used[y + rh][x + k]) solid = false;
        if (!solid) break;
        rh++;
      }
      for (let yy = 0; yy < rh; yy++) for (let xx = 0; xx < rw; xx++) used[y + yy][x + xx] = true;
      rects.push({ x, y, w: rw, h: rh });
    }
  }
  return rects;
}

function pathFromBits(bits) {
  const path = new Path();
  for (const rect of rectangles(bits)) {
    const x = rect.x * SCALE;
    const y = (EM_PX - rect.y - rect.h) * SCALE;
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

/** Checkerboard shown for runtime variables (`▒`, U+2592). */
export function placeholderBits(advance) {
  const bits = blank(advance, EM_PX);
  for (let y = 2; y <= 13; y++) for (let x = 1; x < advance - 1; x++) if ((x + y) % 2 === 0) bits[y][x] = 1;
  return bits;
}

function hexColor(rgb) {
  // A CPAL color record is the bytes B, G, R, A; opentype.js writes the number big-endian.
  return ((rgb[2] << 24) | (rgb[1] << 16) | (rgb[0] << 8) | 0xff) >>> 0;
}

function codepointName(cp) {
  return `uni${cp.toString(16).toUpperCase().padStart(4, '0')}`;
}

/**
 * Builds the font.
 *
 * `glyphs`: `{ text, body, highlight?, source }[]`. `text` is one character or a short sequence. A sequence becomes a
 * ligature (`liga`) of its characters, so pages must keep common ligatures on for those. When two glyphs claim the same
 * text, an identical or blank one is dropped; two different drawings are reported in `conflicts` and the first wins.
 *
 * Returns `{ bytes, conflicts, count }`. Throws if the re-parsed font does not reproduce every bitmap.
 */
export function buildFont({ familyName, glyphs, highlight, placeholderAdvance }) {
  const conflicts = [];
  const chosen = new Map();
  for (const g of glyphs) {
    if (!g.text) continue;
    const ink = inkCount(g.body) + (g.highlight ? inkCount(g.highlight) : 0);
    const prev = chosen.get(g.text);
    if (!prev) {
      chosen.set(g.text, { ...g, ink });
      continue;
    }
    if (sameBits(prev.body, g.body) && sameBits(prev.highlight ?? blank(1, 1), g.highlight ?? blank(1, 1))) continue;
    if (prev.ink === 0 && ink > 0) {
      chosen.set(g.text, { ...g, ink });
      continue;
    }
    if (ink === 0) continue;
    conflicts.push({ text: g.text, kept: prev.source, dropped: g.source });
  }

  const out = [new Glyph({ name: '.notdef', advanceWidth: (placeholderAdvance ?? 8) * SCALE, leftSideBearing: 0, path: new Path() })];
  const byCodepoint = new Map();
  const drawn = [];
  const layers = [];
  const ligatures = [];

  const add = (name, cp, entry) => {
    const advance = entry.body[0].length;
    const glyph = new Glyph({
      name,
      advanceWidth: advance * SCALE,
      leftSideBearing: 0,
      path: pathFromBits(entry.body),
      ...(cp !== undefined ? { unicode: cp, unicodes: cp === 0x20 ? [0x20, 0xa0] : [cp] } : {}),
    });
    const id = out.length;
    out.push(glyph);
    drawn.push({ id, entry });
    if (entry.highlight && inkCount(entry.highlight) > 0) layers.push({ id, name, bits: entry.highlight });
    return id;
  };

  for (const [text, entry] of chosen) {
    const chars = [...text];
    if (chars.length !== 1) continue;
    const cp = chars[0].codePointAt(0);
    byCodepoint.set(cp, add(codepointName(cp), cp, entry));
  }
  if (placeholderAdvance && !byCodepoint.has(0x2592)) {
    byCodepoint.set(0x2592, add('uni2592', 0x2592, { body: placeholderBits(placeholderAdvance), source: 'placeholder' }));
  }
  for (const [text, entry] of chosen) {
    const chars = [...text];
    if (chars.length === 1) continue;
    const components = chars.map((ch) => {
      const cp = ch.codePointAt(0);
      if (!byCodepoint.has(cp)) {
        // Component with no drawing of its own: zero width, so the sequence still shapes into the ligature.
        const id = out.length;
        out.push(new Glyph({ name: codepointName(cp), unicode: cp, unicodes: [cp], advanceWidth: 0, leftSideBearing: 0, path: new Path() }));
        byCodepoint.set(cp, id);
      }
      return byCodepoint.get(cp);
    });
    const name = `liga_${chars.map((ch) => ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')).join('_')}`;
    ligatures.push({ sub: components, by: add(name, undefined, entry), text });
  }

  const layerRecords = [];
  const baseGlyphRecords = [];
  for (const layer of layers) {
    const layerId = out.length;
    out.push(new Glyph({ name: `${layer.name}.hi`, advanceWidth: layer.bits[0].length * SCALE, leftSideBearing: 0, path: pathFromBits(layer.bits) }));
    baseGlyphRecords.push({ glyphID: layer.id, firstLayerIndex: layerRecords.length, numLayers: 2 });
    layerRecords.push({ glyphID: layerId, paletteIndex: 0 });
    layerRecords.push({ glyphID: layer.id, paletteIndex: 0xffff });
  }
  baseGlyphRecords.sort((a, b) => a.glyphID - b.glyphID);

  const tables = {};
  if (layers.length > 0) {
    if (!highlight) throw new Error(`${familyName}: glyphs have a highlight plane but no highlight color was given`);
    tables.cpal = { version: 0, numPaletteEntries: 1, colorRecords: [hexColor(highlight)], colorRecordIndices: [0] };
    tables.colr = { version: 0, baseGlyphRecords, layerRecords };
  }

  const font = new Font({
    familyName,
    styleName: 'Regular',
    unitsPerEm: UNITS_PER_EM,
    ascender: UNITS_PER_EM,
    descender: 0,
    weightClass: 400,
    createdTimestamp: Math.round(Date.UTC(2026, 11, 20) / 1000),
    glyphs: out,
    tables,
  });
  for (const lig of ligatures) font.substitution.addLigature('liga', { sub: lig.sub, by: lig.by });

  const bytes = Buffer.from(font.toArrayBuffer());
  verify(bytes, familyName, drawn, layers.length);
  return { bytes, conflicts, count: chosen.size, ligatures: ligatures.map((l) => l.text) };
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
      cx = sx = cmd.x;
      cy = sy = cmd.y;
    } else if (cmd.type === 'L') {
      n += crosses(cx, cy, cmd.x, cmd.y, x, y);
      cx = cmd.x;
      cy = cmd.y;
    } else if (cmd.type === 'Z') {
      n += crosses(cx, cy, sx, sy, x, y);
      cx = sx;
      cy = sy;
    } else throw new Error(`Unexpected path command ${cmd.type}`);
  }
  return n % 2 === 1;
}

function planeMatches(commands, bits, label, mismatches) {
  for (let y = 0; y < bits.length; y++) {
    for (let x = 0; x < bits[y].length; x++) {
      const on = covers(commands, (x + 0.5) * SCALE, (EM_PX - y - 0.5) * SCALE);
      if (on !== Boolean(bits[y][x])) mismatches.push(`${label} pixel ${x},${y}`);
    }
  }
}

/** Re-parses the font and checks every glyph's advance, body pixels and highlight layer. */
function verify(bytes, familyName, drawn, layerCount) {
  const loaded = parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const mismatches = [];
  const colr = loaded.tables.colr;
  const byBase = new Map((colr?.baseGlyphRecords ?? []).map((r) => [r.glyphID, r]));
  if (byBase.size !== layerCount) mismatches.push(`COLR covers ${byBase.size} glyphs, expected ${layerCount}`);
  for (const { id, entry } of drawn) {
    const glyph = loaded.glyphs.get(id);
    const label = JSON.stringify(entry.text ?? entry.source);
    if (glyph.advanceWidth !== entry.body[0].length * SCALE) mismatches.push(`${label} advance ${glyph.advanceWidth}`);
    planeMatches(glyph.path.commands, entry.body, `${label} body`, mismatches);
    const record = byBase.get(id);
    const hasHighlight = Boolean(entry.highlight) && inkCount(entry.highlight) > 0;
    if (hasHighlight !== Boolean(record)) {
      mismatches.push(`${label} highlight layer ${hasHighlight ? 'missing' : 'unexpected'}`);
      continue;
    }
    if (!record) continue;
    const layers = colr.layerRecords.slice(record.firstLayerIndex, record.firstLayerIndex + record.numLayers);
    if (layers[0]?.paletteIndex !== 0 || layers[1]?.paletteIndex !== 0xffff || layers[1]?.glyphID !== id) {
      mismatches.push(`${label} layer order`);
      continue;
    }
    planeMatches(loaded.glyphs.get(layers[0].glyphID).path.commands, entry.highlight, `${label} highlight`, mismatches);
  }
  for (const { entry } of drawn) {
    const chars = [...(entry.text ?? '')];
    if (chars.length !== 1) continue;
    if (loaded.charToGlyph(chars[0]).unicode !== chars[0].codePointAt(0)) mismatches.push(`${JSON.stringify(entry.text)} missing from cmap`);
  }
  if (mismatches.length) {
    console.error(mismatches.slice(0, 20).join('\n'));
    throw new Error(`${familyName}: ${mismatches.length} font checks failed`);
  }
}
