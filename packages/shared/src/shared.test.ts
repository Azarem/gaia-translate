import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { emitBundle, emitTemplates, escapeAsmString, isValidLanguageCode, moduleName } from './bundle.ts';
import { buildCodeTable, fromEditorText, paginate, parse, plainText, serialize, toEditorText, trigramSimilarity } from './codec.ts';
import { robotrekSettings } from './games/robotrek.ts';
import { compareBest, levelOf, pickWinner, rating10, wilson } from './score.ts';
import { DEFAULT_SELECTION_POLICY, type CatalogString, type VariantLike } from './types.ts';
import { hasErrors, validateTemplate, validateVariant } from './validate.ts';

const genDir = path.resolve(import.meta.dirname, '../../../games/robotrek/generated');
const stringsFile = readdirSync(genDir).find((f) => /^strings\..*\.json$/.test(f))!;
const catalog: CatalogString[] = JSON.parse(readFileSync(path.join(genDir, stringsFile), 'utf8'));
const table = buildCodeTable(robotrekSettings.codes);
const settings = robotrekSettings;
const byKey = new Map(catalog.map((s) => [s.key, s]));

describe('codec', () => {
  it('is lossless for every original, Japanese and retranslated string', () => {
    for (const s of catalog) {
      for (const raw of [s.us, s.jp, s.base]) {
        if (raw !== undefined) expect(serialize(parse(raw))).toBe(raw);
      }
    }
  });

  it('knows every control code used by the game', () => {
    for (const s of catalog) {
      for (const t of parse(s.us)) if (t.t === 'code') expect(table.has(t.name), `${s.key} [${t.body}]`).toBe(true);
    }
  });

  it('parses names, arguments and text', () => {
    const tokens = parse('[DEF][PAL:2]Hi[N]there[END]');
    expect(tokens.map((t) => (t.t === 'code' ? `<${t.name}${t.arg !== undefined ? ':' + t.arg : ''}>` : t.v))).toEqual(['<DEF>', '<PAL:2>', 'Hi', '<N>', 'there', '<END>']);
    expect(plainText('[DEF]Hi[N]there[END]')).toBe('Hithere');
  });

  it('converts to and from the editor representation', () => {
    const raw = '[DEF]One[N]Two[N]Three[END]';
    expect(toEditorText(raw)).toBe('[DEF]One\nTwo\nThree[END]');
    expect(fromEditorText(toEditorText(raw))).toBe(raw);
    expect(fromEditorText('a\r\nb')).toBe('a[N]b');
  });

  it('paginates by page and line codes', () => {
    const pages = paginate(parse('[DEF]a[N]b[FIN]c[END]'), table);
    expect(pages).toHaveLength(2);
    expect(pages[0]!.lines).toHaveLength(2);
  });

  it('measures similarity', () => {
    expect(trigramSimilarity('Hello there', 'Hello there')).toBe(1);
    expect(trigramSimilarity('Hello there', 'Completely unrelated')).toBeLessThan(0.2);
    expect(trigramSimilarity('The robot is broken', 'The robot is broken!')).toBeGreaterThan(0.6);
  });
});

describe('validation', () => {
  const ref = '[DEF]Hello there, [NAM:0]![N]Welcome.[END]';
  const check = (text: string, reference: string | undefined = ref) => validateVariant(text, { settings, reference, table });
  const ids = (text: string, reference?: string) => check(text, reference).filter((i) => i.severity === 'error').map((i) => i.id);

  it('accepts a faithful translation', () => {
    expect(ids('[DEF]Hola, [NAM:0]![N]Bienvenido.[END]')).toEqual([]);
  });

  it('accepts a different window frame and a dropped variable', () => {
    expect(ids('[TPL:27]Hola amigo![END]')).toEqual([]);
    expect(check('[TPL:27]Hola amigo![END]').map((i) => i.id)).toContain('variable-dropped');
  });

  it.each([
    ['empty', '', ['empty']],
    ['backtick', '[DEF]a`b[END]', ['backtick']],
    ['missing terminator', '[DEF]Hola, [NAM:0]!', ['terminator-changed']],
    ['frame removed', 'Hola, [NAM:0]![END]', ['header-changed']],
    ['speaker added', '[DEF][TPL:2]Hola, [NAM:0]![END]', ['header-changed']],
    ['invented variable', '[DEF]Hola [NUM:1][END]', ['codes-changed']],
    ['unknown code', '[DEF]Hola [ZZZ][NAM:0][END]', ['unknown-code']],
    ['bad glyph', '[DEF]¿Qué, [NAM:0]?[END]', ['bad-char']],
    ['unbalanced bracket', '[DEF]Hola [NAM:0] [x[END]', ['bracket']],
  ])('rejects %s', (_n, text, expected) => {
    expect(ids(text)).toEqual(expect.arrayContaining(expected));
  });

  it('refuses to translate script-only strings', () => {
    expect(ids('[DEF]Hola[END]', '[CA][DES]')).toEqual(['not-translatable']);
  });

  it('warns about layout, not errors', () => {
    const long = `[DEF]${'x'.repeat(40)}[NAM:0][END]`;
    const issues = check(long);
    expect(hasErrors(issues)).toBe(false);
    expect(issues.map((i) => i.id)).toContain('line-too-wide');
    const tall = '[DEF]a[N]b[N]c[N]d[N]e[END]';
    expect(check(tall, '[DEF]a[END]').map((i) => i.id)).toContain('too-many-lines');
  });

  it('accepts the maintained retranslation (apart from the curly apostrophe the font lacks)', () => {
    const failures: string[] = [];
    for (const s of catalog) {
      if (s.base === undefined || s.kind === 'system') continue;
      const errors = validateVariant(s.base, { settings, reference: s.us, table, type: s.type }).filter((i) => i.severity === 'error' && i.id !== 'bad-char');
      if (errors.length > 0) failures.push(`${s.key}: ${errors.map((e) => e.id).join(',')}`);
    }
    expect(failures).toEqual([]);
  });

  it('accepts every original string as a variant of itself', () => {
    const failures: string[] = [];
    for (const s of catalog) {
      if (s.kind === 'system') continue;
      const errors = validateVariant(s.us, { settings, reference: s.us, table, type: s.type }).filter((i) => i.severity === 'error');
      if (errors.length > 0) failures.push(`${s.key}: ${errors.map((e) => e.id).join(',')}`);
    }
    expect(failures).toEqual([]);
  });
});

describe('scoring', () => {
  it('matches known Wilson lower bounds', () => {
    expect(wilson(0, 0)).toBe(0);
    expect(wilson(1, 0)).toBeCloseTo(0.2065, 3);
    expect(wilson(10, 0)).toBeCloseTo(0.7225, 3);
    expect(wilson(8, 2)).toBeCloseTo(0.4902, 3);
    expect(rating10(10, 0)).toBe(7.2);
  });

  it('derives levels', () => {
    expect(levelOf(0)).toEqual({ level: 0, into: 0, next: 100 });
    expect(levelOf(250)).toEqual({ level: 2, into: 50, next: 100 });
  });

  const v = (id: string, up: number, down: number, createdAt = '2026-01-01', status: VariantLike['status'] = 'active'): VariantLike => ({
    id, up, down, wilson: wilson(up, down), createdAt, status,
  });

  it('orders by score, net votes then age', () => {
    const list = [v('a', 3, 0, '2026-02-01'), v('b', 3, 0, '2026-01-01'), v('c', 10, 0)].sort(compareBest).map((x) => x.id);
    expect(list).toEqual(['c', 'b', 'a']);
  });

  it('auto-selects only with enough net votes and a clear margin', () => {
    const policy = DEFAULT_SELECTION_POLICY;
    expect(pickWinner([v('a', 2, 0)], policy)).toBeNull();
    expect(pickWinner([v('a', 3, 0)], policy)).toBe('a');
    expect(pickWinner([v('a', 5, 0), v('b', 5, 0)], policy)).toBeNull();
    expect(pickWinner([v('a', 20, 0), v('b', 3, 0)], policy)).toBe('a');
    expect(pickWinner([v('a', 20, 0, '2026-01-01', 'hidden'), v('b', 3, 0)], policy)).toBe('b');
    expect(pickWinner([v('a', 20, 0)], { ...policy, mode: 'manual' })).toBeNull();
  });
});

describe('bundle', () => {
  it('validates language codes and names', () => {
    expect(isValidLanguageCode('es')).toBe(true);
    expect(isValidLanguageCode('pt-br')).toBe(true);
    expect(isValidLanguageCode('E')).toBe(false);
    expect(isValidLanguageCode('gaialabs')).toBe(true);
    expect(isValidLanguageCode('north-america')).toBe(true);
    expect(isValidLanguageCode('x')).toBe(false);
    expect(isValidLanguageCode('a--b')).toBe(false);
    expect(isValidLanguageCode('a'.repeat(41))).toBe(false);
    expect(isValidLanguageCode('../x')).toBe(false);
    expect(moduleName('PT-BR')).toBe('lang-pt-br');
    expect(() => escapeAsmString('a`b')).toThrow();
    expect(() => escapeAsmString('a\nb')).toThrow();
  });

  // Needs a sibling checkout of RobotrekRetranslated (CI clones it; the deploy workflows skip this check).
  const baseDir = path.resolve(import.meta.dirname, '../../../../RobotrekRetranslated/modules/base');
  it.skipIf(!existsSync(path.join(baseDir, 'language.json')))('reproduces the base module, which the gaialabs set publishes to', async () => {
    const files = new Map<string, string>();
    const walk = (dir: string, rel = ''): void => {
      for (const f of readdirSync(dir, { withFileTypes: true })) {
        if (f.isDirectory()) walk(path.join(dir, f.name), `${rel}${f.name}/`);
        else files.set(`${rel}${f.name}`, readFileSync(path.join(dir, f.name), 'utf8').replace(/\r\n/g, '\n'));
      }
    };
    walk(baseDir);
    const info = JSON.parse(files.get('language.json')!);
    const winners: { key: string; text: string; author: string }[] = [];
    for (const [name, text] of files) {
      if (!name.startsWith('strings/')) continue;
      for (const m of text.matchAll(/^string_([0-9A-Fa-f]+)!\s+`([^`]*)`/gm)) winners.push({ key: m[1]!.toUpperCase(), text: m[2]!, author: info.credits[0] });
    }
    expect(winners.length).toBe(info.strings);
    const tpl = files.get(robotrekSettings.templates!.file)!;
    const list = /\[\n([\s\S]*?)\n\]/.exec(tpl)![1]!.split('\n').map((l) => /&(\S+)/.exec(l)![1]!);
    const texts = new Map([...tpl.matchAll(/^(\w+)!? `([^`]*)`$/gm)].map((m) => [m[1]!, m[2]!]));
    const result = await emitBundle({ code: info.code, name: info.name, nativeName: info.nativeName, game: 'robotrek' }, catalog, winners, {
      spec: robotrekSettings.templates!,
      texts: list.map((l) => texts.get(l)!),
    });
    const emitted = new Map(result.files.map((f) => [f.path.slice(`lang-${info.code}/`.length), f.content]));
    expect([...emitted.keys()].sort()).toEqual([...files.keys()].sort());
    for (const [name, content] of emitted) expect(files.get(name), name).toBe(content);
  });

  it('is deterministic and rejects unknown strings', async () => {
    const lang = { code: 'xx', name: 'Test', game: 'robotrek' };
    const first = catalog.find((s) => s.kind === 'dialog')!;
    const a = await emitBundle(lang, catalog, [{ key: first.key, text: '[DEF]Hi[END]' }]);
    const b = await emitBundle(lang, catalog, [{ key: first.key, text: '[DEF]Hi[END]' }]);
    expect(a.hash).toBe(b.hash);
    await expect(emitBundle(lang, catalog, [{ key: 'FFFFFF', text: 'x' }])).rejects.toThrow(/not in the robotrek catalog/);
  });

  it('writes console strings as consolestring lines and keeps their tilde out', async () => {
    const lang = { code: 'xx', name: 'Test', game: 'robotrek' };
    const menu = catalog.find((s) => s.type === 'console' && s.kind === 'menu')!;
    const result = await emitBundle(lang, catalog, [{ key: menu.key, text: menu.us }]);
    const content = result.files.filter((f) => f.path.endsWith('.patch.asm')).map((f) => f.content).join('\n');
    expect(content).toContain(`consolestring_${menu.key}! ~${menu.us}~`);
    await expect(emitBundle(lang, catalog, [{ key: menu.key, text: 'a~b' }])).rejects.toThrow(/tilde/);
    expect(validateVariant('a~b', { settings, reference: menu.us, table, type: 'console' }).map((i) => i.id)).toContain('tilde');
  });
});

describe('templates', () => {
  const spec = robotrekSettings.templates!;
  const index = path.resolve(import.meta.dirname, '../../../games/robotrek/generated/index.json');

  it('accepts every original template and rejects broken ones', () => {
    const table = buildCodeTable(robotrekSettings.codes);
    if (existsSync(index)) {
      const { templates } = JSON.parse(readFileSync(index, 'utf8'));
      expect(templates.na).toHaveLength(spec.labels.length);
      for (const t of templates.na) expect(validateTemplate(t, robotrekSettings, table).filter((i) => i.severity === 'error')).toEqual([]);
    }
    expect(validateTemplate('', robotrekSettings, table)).toEqual([]);
    expect(validateTemplate('[PAL:2]Mint:[N][PAL:0]', robotrekSettings, table)).toEqual([]);
    expect(validateTemplate('[ZZZ]', robotrekSettings, table).map((i) => i.id)).toContain('unknown-code');
    expect(validateTemplate('`', robotrekSettings, table).map((i) => i.id)).toContain('backtick');
    expect(validateTemplate('x'.repeat(201), robotrekSettings, table).map((i) => i.id)).toContain('too-long');
  });

  it('rewrites the whole list: originals in place, new entries after them', () => {
    const texts = spec.labels.map((_, i) => `T${i}`).concat(['[POS:2,2][BOX:E,1,0]']);
    const out = emitTemplates({ code: 'es', name: 'Spanish', game: 'robotrek' }, { spec, texts });
    expect(out).toContain(`?INCLUDE '${spec.block}'`);
    expect(out).toContain(`${spec.list}! [`);
    expect(out).toContain('string_08D8AA! `T0`');
    expect(out).toContain('&template_1E');
    expect(out.indexOf('template_1E `[POS:2,2][BOX:E,1,0]`')).toBeGreaterThan(out.indexOf('string_08DA20! `T29`'));
    expect(() => emitTemplates({ code: 'es', name: 'Spanish', game: 'robotrek' }, { spec, texts: [] })).toThrow();
  });
});
