import { readdirSync } from 'node:fs';
import { buildCodeTable } from '../../packages/shared/src/codec.ts';
import { robotrekSettings } from '../../packages/shared/src/games/robotrek.ts';
import type { CatalogString } from '../../packages/shared/src/types.ts';
import { validateVariant } from '../../packages/shared/src/validate.ts';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './harness.ts';

const seed = (f: string) => readFileSync(path.resolve(import.meta.dirname, '../seed', f), 'utf8');

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
  await t.db.exec(seed('robotrek_catalog.sql'));
  await t.db.exec(seed('robotrek_en.sql'));
});

describe('generated seeds', () => {
  it('load the full catalog', async () => {
    const [{ n }] = await t.q<{ n: string }>(`select count(*)::text n from public.catalog_strings c join public.games g on g.id = c.game_id where g.slug = 'robotrek'`);
    expect(Number(n)).toBeGreaterThan(2000);
  });

  it('flags script-only strings as not translatable', async () => {
    const rows = await t.q<{ rule: string }>(`select distinct public.validate_variant_text(c.game_id, c.key, c.us) rule from public.catalog_strings c where c.kind = 'system'`);
    expect(rows.map((r) => r.rule).sort()).toEqual(['empty', 'not-translatable']);
  });

  it('server validation accepts every original string as a variant of itself', async () => {
    const bad = await t.q<{ key: string; rule: string }>(
      `select c.key, public.validate_variant_text(c.game_id, c.key, c.us) as rule
       from public.catalog_strings c join public.games g on g.id = c.game_id where g.slug = 'robotrek'
         and c.kind <> 'system' and public.validate_variant_text(c.game_id, c.key, c.us) is not null limit 20`);
    expect(bad).toEqual([]);
  });

  it('seeds the en reference language with locked winners', async () => {
    const [{ n }] = await t.q<{ n: string }>(
      `select count(*)::text n from public.string_state s join public.languages l on l.id = s.language_id
       where l.code = 'gaialabs' and s.selection_mode = 'locked' and s.selected_variant_id is not null`);
    expect(Number(n)).toBeGreaterThan(100);
    const [{ xp }] = await t.q<{ xp: number }>(`select xp from public.profiles where handle = 'gaia_team'`);
    expect(xp).toBe(0);
    const outbox = await t.q(`select 1 from public.discord_outbox`);
    expect(outbox).toHaveLength(0);
  });

  it('en winners pass server validation (known data issue: curly apostrophes outside the font)', async () => {
    const bad = await t.q<{ key: string; rule: string }>(
      `select v.string_key as key, public.validate_variant_text(v.game_id, v.string_key, v.text) as rule
       from public.variants v join public.languages l on l.id = v.language_id where l.code = 'gaialabs'
         and public.validate_variant_text(v.game_id, v.string_key, v.text) is not null limit 20`);
    // The reference text is imported as-is; the only tolerated deviation is a glyph the font lacks.
    expect(bad.filter((b) => b.rule !== 'bad-char')).toEqual([]);
  });
});

describe('TypeScript and SQL validators agree', () => {
  it('on originals, retranslations and mutated variants', async () => {
    const dir = path.resolve(import.meta.dirname, '../../games/robotrek/generated');
    const file = readdirSync(dir).find((f) => /^strings\..*\.json$/.test(f))!;
    const strings: CatalogString[] = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
    const table = buildCodeTable(robotrekSettings.codes);
    const cases: { key: string; text: string }[] = [];
    for (const [i, s] of strings.entries()) {
      if (s.kind === 'system') continue;
      cases.push({ key: s.key, text: s.us });
      if (s.base) cases.push({ key: s.key, text: s.base });
      if (i % 7 === 0) {
        cases.push({ key: s.key, text: s.us.replace(/\[(END|NXT)\]$/, '') });
        cases.push({ key: s.key, text: s.us.replace(/^\[[A-Z0-9:]+\]/, '') });
        cases.push({ key: s.key, text: `${s.us}[NUM:1]` });
        cases.push({ key: s.key, text: s.us.replace(/[A-Za-z]/, '¿') });
        cases.push({ key: s.key, text: s.us.replace(/\[N\]/, '[ZZZ]') });
      }
    }
    const rows = await t.q<{ key: string; text: string; rule: string | null }>(
      `select c.key, x.text, public.validate_variant_text(c.game_id, c.key, x.text) as rule
       from jsonb_to_recordset($1::jsonb) as x(key text, text text)
       join public.catalog_strings c on c.key = x.key`, [JSON.stringify(cases)]);
    expect(rows.length).toBe(cases.length);
    const mismatches: string[] = [];
    for (const r of rows) {
      const ref = strings.find((s) => s.key === r.key)!;
      const ts = validateVariant(r.text, { settings: robotrekSettings, reference: ref.us, table, type: ref.type }).filter((i) => i.severity === 'error');
      const tsIds = ts.map((i) => i.id) as string[];
      const sqlOk = r.rule === null;
      const tsOk = tsIds.length === 0;
      // SQL reports the first violated rule; it must be one TypeScript also reports.
      if (sqlOk !== tsOk || (!sqlOk && !tsIds.includes(r.rule!))) mismatches.push(`${r.key} sql=${r.rule} ts=${tsIds.join(',')} :: ${r.text.slice(0, 60)}`);
    }
    expect(mismatches.slice(0, 10)).toEqual([]);
  });
});
