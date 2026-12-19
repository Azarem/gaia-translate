/**
 * Spike S1/S2: proves that a generated `lang-xx` module (a) can override a string that the `base`
 * module already overrides and (b) still rebuilds when strings grow substantially.
 *
 *   node scripts/spike-rebuild.ts <path to RobotrekRetranslated checkout> <ROM path>
 *
 * Builds two ROMs into a temp folder (base only vs base + generated module) and prints both SHA-1s.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { emitBundle } from '../../../packages/shared/src/bundle.ts';
import type { CatalogString } from '../../../packages/shared/src/types.ts';
import { readFileSync } from 'node:fs';

const repo = path.resolve(process.argv[2] ?? '../../../../RobotrekRetranslated');
const rom = process.argv[3] ?? process.env.ROM_PATH;
if (!rom) throw new Error('Pass the ROM path as 2nd argument or set ROM_PATH');

const catalog = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, '../generated', JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../generated/index.json'), 'utf8')).stringsFile), 'utf8'),
) as CatalogString[];

const growth = Number(process.env.GROWTH ?? 2);
const winners = catalog
  .filter((s) => s.kind === 'dialog' && !s.us.includes('[JMP') && s.us.length > 60)
  .slice(0, 60)
  .map((s) => {
    // Repeat the visible sentence to simulate a verbose translation.
    const body = s.us.replace(/\[(END|NXT|FIN)\]$/, '');
    const end = /\[(END|NXT|FIN)\]$/.exec(s.us)?.[0] ?? '';
    return { key: s.key, text: growth > 1 ? `${body}[FIN]${body.replace(/^(\[[A-Z0-9]+(:[^\]]*)?\])+/, '')}${end}`.slice(0, 1400) : s.us };
  });
// 05A5B2 is overridden by base/chapter_01 as well: the generated module must win without a duplicate-label error.
const baseOverridden = catalog.find((s) => s.key === '05A5B2')!;
winners.push({ key: baseOverridden.key, text: baseOverridden.base!.replace('Hey, isn\'t', 'SPIKE: Hey, isn\'t') });

const bundle = await emitBundle({ code: 'zz', name: 'Spike', game: 'robotrek' }, catalog, winners);
const tmp = mkdtempSync(path.join(os.tmpdir(), 'gaia-spike-'));
for (const f of bundle.files) {
  const full = path.join(tmp, f.path);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, f.content);
}
console.log(`Spike module written to ${tmp} (${bundle.count} strings, hash ${bundle.hash.slice(0, 12)})`);

const baserom = await import(pathToFileURL(path.join(repo, 'node_modules/@gaialabs/robotrek-baserom/dist/index.mjs')).href);
const extracted = path.join(repo, 'extracted');
const baseModules = [path.join(repo, 'modules/base').replace(/\\/g, '/')];

await baserom.rebuild(extracted, path.join(tmp, 'base.smc'), '', baseModules);
await baserom.rebuild(extracted, path.join(tmp, 'lang.smc'), '', [...baseModules, path.join(tmp, 'lang-zz').replace(/\\/g, '/')]);
