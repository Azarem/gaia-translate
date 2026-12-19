import { describe, expect, it } from 'vitest';
import { parseRepo, publishBundle, readTextFile, type GitHubRequest } from './github.ts';

type Handler = (params: Record<string, unknown>) => unknown;

/** In-memory GitHub: a repo with one default-branch tree and optional existing bot branch / PR. */
function fakeGitHub(opts: { existing?: Record<string, string>; branch?: boolean; pr?: boolean; sameTree?: boolean } = {}) {
  const calls: { route: string; params: Record<string, unknown> }[] = [];
  const existing = opts.existing ?? {};
  const tree = Object.entries(existing).map(([p]) => p);
  const handlers: Record<string, Handler> = {
    'GET /repos/{owner}/{repo}': () => ({ default_branch: 'main' }),
    'GET /repos/{owner}/{repo}/git/ref/{ref}': (p) => {
      if (p.ref === 'heads/main') return { object: { sha: 'base-sha' } };
      if (opts.branch) return { object: { sha: 'old-bot' } };
      throw Object.assign(new Error('Not Found'), { status: 404 });
    },
    'GET /repos/{owner}/{repo}/git/commits/{commit_sha}': () => ({ tree: { sha: 'base-tree' } }),
    'GET /repos/{owner}/{repo}/git/trees/{tree_sha}': (p) => {
      if (p.tree_sha === 'base-tree') return { tree: [{ path: 'modules', type: 'tree', sha: 'modules-tree' }], truncated: false };
      if (p.tree_sha === 'modules-tree') return { tree: tree.length ? [{ path: 'lang-es', type: 'tree', sha: 'dir-tree' }] : [], truncated: false };
      return { tree: tree.map((full) => ({ path: full.replace('modules/lang-es/', ''), type: 'blob' })), truncated: false };
    },
    'POST /repos/{owner}/{repo}/git/trees': () => ({ sha: opts.sameTree ? 'base-tree' : 'new-tree' }),
    'POST /repos/{owner}/{repo}/git/commits': () => ({ sha: 'new-commit' }),
    'PATCH /repos/{owner}/{repo}/git/refs/{ref}': () => ({}),
    'POST /repos/{owner}/{repo}/git/refs': () => ({}),
    'GET /repos/{owner}/{repo}/pulls': () => (opts.pr ? [{ number: 7, html_url: 'https://github.com/o/r/pull/7' }] : []),
    'PATCH /repos/{owner}/{repo}/pulls/{pull_number}': () => ({}),
    'POST /repos/{owner}/{repo}/pulls': () => ({ number: 12, html_url: 'https://github.com/o/r/pull/12' }),
    'GET /repos/{owner}/{repo}/contents/{path}': (p) => {
      if (p.path === 'modules/manifest.json') return { type: 'file', content: btoa('{"a":1}') };
      throw Object.assign(new Error('Not Found'), { status: 404 });
    },
  };
  const request: GitHubRequest = async (route, params = {}) => {
    calls.push({ route, params });
    const h = handlers[route];
    if (!h) throw new Error(`unexpected request ${route}`);
    return { data: h(params) };
  };
  return { request, calls };
}

const input = {
  branch: 'translate/lang-es',
  replaceDirs: ['modules/lang-es'],
  files: [
    { path: 'modules/lang-es/language.json', content: '{}' },
    { path: 'modules/lang-es/strings/a.patch.asm', content: 'x' },
  ],
  commitMessage: 'msg',
  prTitle: 'title',
  prBody: 'body',
};
const repo = parseRepo('o/r');

describe('github publish', () => {
  it('rejects malformed repository names', () => {
    expect(() => parseRepo('nope')).toThrow();
    expect(() => parseRepo('a/b/c')).toThrow();
  });

  it('creates the branch and a pull request for a new language', async () => {
    const gh = fakeGitHub();
    const out = await publishBundle(gh.request, repo, input);
    expect(out).toMatchObject({ changed: true, commitSha: 'new-commit', prNumber: 12, reusedPr: false });
    const create = gh.calls.find((c) => c.route === 'POST /repos/{owner}/{repo}/git/refs');
    expect(create?.params.ref).toBe('refs/heads/translate/lang-es');
    const treeCall = gh.calls.find((c) => c.route === 'POST /repos/{owner}/{repo}/git/trees')!;
    expect((treeCall.params.tree as unknown[]).length).toBe(2);
  });

  it('deletes stale files below the module directory only', async () => {
    const gh = fakeGitHub({ existing: { 'modules/lang-es/language.json': '', 'modules/lang-es/strings/old.patch.asm': '' } });
    await publishBundle(gh.request, repo, input);
    const treeCall = gh.calls.find((c) => c.route === 'POST /repos/{owner}/{repo}/git/trees')!;
    const deletions = (treeCall.params.tree as { path: string; sha?: null }[]).filter((e) => e.sha === null);
    expect(deletions.map((d) => d.path)).toEqual(['modules/lang-es/strings/old.patch.asm']);
  });

  it('force-updates an existing bot branch and refreshes its open pull request', async () => {
    const gh = fakeGitHub({ branch: true, pr: true });
    const out = await publishBundle(gh.request, repo, input);
    expect(out).toMatchObject({ changed: true, prNumber: 7, reusedPr: true });
    expect(gh.calls.some((c) => c.route === 'PATCH /repos/{owner}/{repo}/git/refs/{ref}' && c.params.force === true)).toBe(true);
    expect(gh.calls.some((c) => c.route === 'POST /repos/{owner}/{repo}/pulls')).toBe(false);
  });

  it('does nothing when the repository already has identical content', async () => {
    const gh = fakeGitHub({ sameTree: true });
    expect(await publishBundle(gh.request, repo, input)).toEqual({ changed: false, base: 'main' });
    expect(gh.calls.some((c) => c.route.startsWith('POST /repos/{owner}/{repo}/git/commits'))).toBe(false);
  });

  it('reads text files and tolerates missing ones', async () => {
    const gh = fakeGitHub();
    expect(await readTextFile(gh.request, repo, 'modules/manifest.json', 'main')).toBe('{"a":1}');
    expect(await readTextFile(gh.request, repo, 'missing.json', 'main')).toBeNull();
  });
});
