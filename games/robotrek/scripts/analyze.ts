/**
 * Prints statistics about the original strings: code vocabulary, line widths per window header and
 * page heights. Used to derive (and re-verify) `settings.box` in `src/settings.ts`.
 *
 * Usage: node scripts/analyze.ts [baserom] [retranslation]
 */
import path from 'node:path';
import { buildCatalogStrings } from '../src/catalog.ts';
import { buildCodeTable, lineWidth, paginate, parse } from '../../../packages/shared/src/codec.ts';
import { robotrekSettings } from '../../../packages/shared/src/games/robotrek.ts';

const baserom = process.argv[2] ?? path.resolve(import.meta.dirname, '../../../../gaia-robotrek-baserom');
const retranslation = process.argv[3] ?? path.resolve(import.meta.dirname, '../../../../RobotrekRetranslated');
const { strings } = buildCatalogStrings({ baserom, retranslation });
const table = buildCodeTable(robotrekSettings.codes);

const codeCounts = new Map<string, number>();
const unknown = new Map<string, number>();
const widths = new Map<string, Map<number, number>>(); // header -> width -> count
const heights = new Map<string, Map<number, number>>();
let roundTripFailures = 0;

for (const s of strings) {
  const tokens = parse(s.us);
  for (const t of tokens) {
    if (t.t !== 'code') continue;
    codeCounts.set(t.name, (codeCounts.get(t.name) ?? 0) + 1);
    if (!table.has(t.name)) unknown.set(t.body, (unknown.get(t.body) ?? 0) + 1);
  }
  const header = tokens.find((t) => t.t === 'code' && table.get(t.name)?.category === 'header');
  const hk = header && header.t === 'code' ? header.name : '(none)';
  for (const page of paginate(tokens, table)) {
    const hm = heights.get(hk) ?? new Map<number, number>();
    hm.set(page.lines.length, (hm.get(page.lines.length) ?? 0) + 1);
    heights.set(hk, hm);
    for (const line of page.lines) {
      const w = lineWidth(line, table, robotrekSettings.varWidth);
      const wm = widths.get(hk) ?? new Map<number, number>();
      wm.set(w, (wm.get(w) ?? 0) + 1);
      widths.set(hk, wm);
    }
  }
}

function dist(m: Map<number, number>): string {
  return [...m.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([k, v]) => `${k}:${v}`)
    .join(' ');
}

console.log(`strings: ${strings.length} (round-trip failures: ${roundTripFailures})`);
console.log('codes:', [...codeCounts.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(' '));
console.log('unknown codes:', [...unknown.entries()].map(([k, v]) => `[${k}]=${v}`).join(' ') || '(none)');
for (const [h, m] of [...widths.entries()].sort()) {
  const max = Math.max(...m.keys());
  const maxRows = Math.max(...(heights.get(h)?.keys() ?? [0]));
  console.log(`header ${h}: max width ${max}, max rows ${maxRows}\n  widths ${dist(m)}\n  rows   ${dist(heights.get(h)!)}`);
}
