import { describe, expect, it, vi } from 'vitest';
import { emitBundle, formatManifest, upsertLanguageOption } from '../../../packages/shared/src/index.ts';
import { parseRepo } from '../_shared/github.ts';
import { handle, prBody, type Claim, type PublishDeps, type PublishPatch } from './handler.ts';

const JOB = '11111111-1111-1111-1111-111111111111';

const claim = (over: Partial<Claim> = {}): Claim => ({
  job: { id: JOB, requested_by: 'u1', stats: { count: 2, total: 3, note: 'Ready for review' } },
  snapshot: {
    code: 'es',
    name: 'Spanish',
    native_name: 'Español',
    target: 'lang-es',
    winners: [
      { key: '000001', text: '[DEF]Hola[END]', variant_id: 'v1', credit: 'Alice' },
      { key: '000002', text: '[DEF]Adiós[END]', variant_id: 'v2', credit: null },
    ],
  },
  game: { slug: 'robotrek', repo: 'Azarem/RobotrekRetranslated', modules_path: 'modules' },
  language: { id: 'l1', code: 'es', name: 'Spanish', publish_target: 'lang-es' },
  ...over,
});

const catalog = [
  { key: '000001', scene: 'Town', actor: 'actor_town' },
  { key: '000002', scene: 'Town', actor: 'actor_town' },
  { key: '000003', scene: 'Lab', actor: 'actor_lab' },
];

function setup(over: Partial<PublishDeps> = {}, c: Claim | null = claim()) {
  const updates: PublishPatch[] = [];
  const published: Parameters<PublishDeps['github']['publishBundle']>[1][] = [];
  const deps: PublishDeps = {
    authorize: async () => true,
    claim: async () => c,
    update: async (_id, patch) => void updates.push(patch),
    loadCatalog: async () => catalog,
    emitBundle,
    upsertLanguageOption,
    formatManifest,
    parseRepo,
    github: {
      defaultBranch: async () => 'main',
      readTextFile: async () => JSON.stringify({ name: '0.1', modules: [] }),
      publishBundle: async (_repo, input) => {
        published.push(input);
        return { changed: true, base: 'main', commitSha: 'c0ffee', branch: input.branch, prNumber: 5, prUrl: 'https://github.com/o/r/pull/5', reusedPr: false };
      },
    },
    saveArtifact: vi.fn(async () => undefined),
    siteUrl: 'https://translate.gaia.studio/',
    ...over,
  };
  return { deps, updates, published };
}

const post = (body: unknown) => new Request('https://x.test/publish-language', { method: 'POST', body: JSON.stringify(body) });

describe('publish-language', () => {
  it('rejects unauthorised callers and bad input', async () => {
    expect((await handle(post({ job_id: JOB }), setup({ authorize: async () => false }).deps)).status).toBe(403);
    expect((await handle(post({ job_id: 'nope' }), setup().deps)).status).toBe(400);
  });

  it('skips jobs that cannot be claimed (already running or finished)', async () => {
    const { deps, updates } = setup({}, null);
    expect(await (await handle(post({ job_id: JOB }), deps)).json()).toEqual({ skipped: true });
    expect(updates).toEqual([]);
  });

  it('publishes the module and the manifest option, then records the pull request', async () => {
    const { deps, updates, published } = setup();
    const res = await handle(post({ job_id: JOB }), deps);
    expect(res.status).toBe(200);

    const input = published[0]!;
    expect(input.branch).toBe('translate/lang-es');
    expect(input.replaceDirs).toEqual(['modules/lang-es']);
    const paths = input.files.map((f) => f.path);
    expect(paths).toContain('modules/lang-es/language.json');
    expect(paths).toContain('modules/lang-es/strings/lang_es_town.patch.asm');
    expect(paths).toContain('modules/manifest.json');
    const town = input.files.find((f) => f.path.endsWith('lang_es_town.patch.asm'))!.content;
    expect(town).toContain("?INCLUDE 'actor_town'");
    expect(town).toContain('string_000001! `[DEF]Hola[END]`');
    const manifest = JSON.parse(input.files.find((f) => f.path === 'modules/manifest.json')!.content);
    expect(JSON.stringify(manifest)).toContain('"module":"lang-es"');
    expect(input.prBody).toContain('Ready for review');
    expect(input.prBody).toContain('https://translate.gaia.studio/g/robotrek/es');

    expect(updates).toEqual([expect.objectContaining({ status: 'pr_open', pr_number: 5, pr_url: 'https://github.com/o/r/pull/5', commit_sha: 'c0ffee', branch: 'translate/lang-es', error: null })]);
    expect(updates[0]!.bundle_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('honours an admin-chosen publish target', async () => {
    const c = claim({ language: { id: 'l1', code: 'es', name: 'Spanish', publish_target: 'lang-es-latam' } });
    const { deps, published } = setup({}, c);
    await handle(post({ job_id: JOB }), deps);
    expect(published[0]!.replaceDirs).toEqual(['modules/lang-es-latam']);
    expect(published[0]!.files.every((f) => f.path === 'modules/manifest.json' || f.path.startsWith('modules/lang-es-latam/'))).toBe(true);
  });

  it('publishes the base module with its full template list and leaves the manifest alone', async () => {
    const spec = { block: 'chunk_08D15C', list: 'string_list_08D86E', labels: ['string_08D8AA', 'string_08D8B5'], file: 'templates.patch.asm' };
    const base = claim({
      snapshot: { ...claim().snapshot, code: 'gaialabs', target: 'base', templates: ['[PAL:2]Tetron[PAL:0]', '', '[POS:2,2][BOX:E,1,0]'] },
      game: { ...claim().game, templates: spec },
      language: { id: 'l1', code: 'gaialabs', name: 'GaiaLabs', publish_target: 'base' },
    });
    const { deps, published } = setup({}, base);
    await handle(post({ job_id: JOB }), deps);
    const input = published[0]!;
    expect(input.replaceDirs).toEqual(['modules/base']);
    const paths = input.files.map((f) => f.path);
    expect(paths).not.toContain('modules/manifest.json');
    expect(paths).toContain('modules/base/language.json');
    expect(paths).toContain('modules/base/strings/lang_gaialabs_town.patch.asm');
    const tpl = input.files.find((f) => f.path === 'modules/base/templates.patch.asm')!.content;
    expect(tpl).toContain("?INCLUDE 'chunk_08D15C'");
    expect(tpl).toContain('string_list_08D86E! [');
    expect(tpl).toMatch(/&string_08D8AA\s+;00\n\s+&string_08D8B5\s+;01\n\s+&template_02\s+;02\n\]/);
    expect(tpl).toContain('string_08D8AA! `[PAL:2]Tetron[PAL:0]`');
    expect(tpl).toContain('string_08D8B5! ``');
    expect(tpl).toContain('template_02 `[POS:2,2][BOX:E,1,0]`');
    expect(tpl.indexOf('template_02 `')).toBeGreaterThan(tpl.indexOf('string_08D8B5!'));
  });

    it('closes the job when the repository is already up to date', async () => {
    const { deps, updates } = setup({
      github: {
        defaultBranch: async () => 'main',
        readTextFile: async () => null,
        publishBundle: async () => ({ changed: false, base: 'main' }),
      },
    });
    await handle(post({ job_id: JOB }), deps);
    expect(updates[0]).toMatchObject({ status: 'closed', error: 'no_changes' });
  });

  it('records failures on the job', async () => {
    const { deps, updates } = setup({
      github: {
        defaultBranch: async () => 'main',
        readTextFile: async () => null,
        publishBundle: async () => {
          throw new Error('Resource not accessible by integration');
        },
      },
    });
    const res = await handle(post({ job_id: JOB }), deps);
    expect(res.status).toBe(500);
    expect(updates[0]).toMatchObject({ status: 'failed', error: 'Resource not accessible by integration' });
  });

  it('fails the job when a winner is not part of the catalog', async () => {
    const { deps, updates } = setup({ loadCatalog: async () => catalog.slice(1) });
    await handle(post({ job_id: JOB }), deps);
    expect(updates[0]).toMatchObject({ status: 'failed' });
    expect(updates[0]!.error).toContain('000001');
  });

  it('credits contributors in the pull request body', async () => {
    const bundle = await emitBundle({ code: 'es', name: 'Spanish', game: 'robotrek' }, catalog, [{ key: '000001', text: 'x', author: 'Alice' }]);
    expect(prBody(claim(), bundle, 'https://t.example')).toContain('**Contributors:** Alice');
  });
});
