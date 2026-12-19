/**
 * GitHub Git Data API operations used by publish-language. Everything goes through an injected `request` function
 * (Octokit's `request` in production, a fake in tests), so this module has no runtime dependencies.
 *
 * A publish replaces the language module directory completely (files that are no longer part of the bundle are
 * removed), updates a bot branch with a single commit on top of the default branch, and opens or refreshes one pull request.
 */

export type GitHubRequest = (route: string, params?: Record<string, unknown>) => Promise<{ data: any; status?: number }>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface RepoRef {
  owner: string;
  repo: string;
}

export function parseRepo(full: string): RepoRef {
  const [owner, repo, ...rest] = full.split('/');
  if (!owner || !repo || rest.length > 0) throw new Error(`Invalid repository "${full}" (expected owner/name)`);
  return { owner, repo };
}

const isNotFound = (e: unknown) => typeof e === 'object' && e !== null && (e as { status?: number }).status === 404;

export interface RepoFile {
  path: string;
  content: string;
}

export interface PublishInput {
  /** Bot branch that carries the change, e.g. `translate/lang-es`. */
  branch: string;
  /** Directories that are replaced as a whole: stale files below them are deleted. */
  replaceDirs: string[];
  files: RepoFile[];
  commitMessage: string;
  prTitle: string;
  prBody: string;
}

export type PublishOutcome =
  | { changed: false; base: string }
  | { changed: true; base: string; commitSha: string; branch: string; prNumber: number; prUrl: string; reusedPr: boolean };

export async function defaultBranch(request: GitHubRequest, r: RepoRef): Promise<string> {
  const { data } = await request('GET /repos/{owner}/{repo}', { ...r });
  return data.default_branch as string;
}

/** Text content of a file at the default branch head, or null when it does not exist. */
export async function readTextFile(request: GitHubRequest, r: RepoRef, path: string, ref: string): Promise<string | null> {
  try {
    const { data } = await request('GET /repos/{owner}/{repo}/contents/{path}', { ...r, path, ref });
    if (Array.isArray(data) || data.type !== 'file') return null;
    const bin = atob(String(data.content).replace(/\n/g, ''));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

/** Relative paths of all blobs below `dir` in the given root tree (empty when the directory does not exist). */
async function listDir(request: GitHubRequest, r: RepoRef, rootTree: string, dir: string): Promise<string[]> {
  let sha = rootTree;
  for (const segment of dir.split('/').filter(Boolean)) {
    const { data } = await request('GET /repos/{owner}/{repo}/git/trees/{tree_sha}', { ...r, tree_sha: sha });
    const entry = (data.tree as { path: string; type: string; sha: string }[]).find((e) => e.path === segment && e.type === 'tree');
    if (!entry) return [];
    sha = entry.sha;
  }
  const { data } = await request('GET /repos/{owner}/{repo}/git/trees/{tree_sha}', { ...r, tree_sha: sha, recursive: '1' });
  if (data.truncated) throw new Error(`Directory ${dir} is too large to publish safely`);
  return (data.tree as { path: string; type: string }[]).filter((e) => e.type === 'blob').map((e) => e.path);
}

export async function publishBundle(request: GitHubRequest, r: RepoRef, input: PublishInput): Promise<PublishOutcome> {
  const base = await defaultBranch(request, r);
  const { data: ref } = await request('GET /repos/{owner}/{repo}/git/ref/{ref}', { ...r, ref: `heads/${base}` });
  const baseSha = ref.object.sha as string;
  const { data: baseCommit } = await request('GET /repos/{owner}/{repo}/git/commits/{commit_sha}', { ...r, commit_sha: baseSha });
  const baseTree = baseCommit.tree.sha as string;

  const keep = new Set(input.files.map((f) => f.path));
  const entries: Record<string, unknown>[] = input.files.map((f) => ({ path: f.path, mode: '100644', type: 'blob', content: f.content }));
  for (const dir of input.replaceDirs) {
    for (const rel of await listDir(request, r, baseTree, dir)) {
      const path = `${dir}/${rel}`;
      if (!keep.has(path)) entries.push({ path, mode: '100644', type: 'blob', sha: null });
    }
  }

  const { data: tree } = await request('POST /repos/{owner}/{repo}/git/trees', { ...r, base_tree: baseTree, tree: entries });
  if (tree.sha === baseTree) return { changed: false, base };

  const { data: commit } = await request('POST /repos/{owner}/{repo}/git/commits', {
    ...r,
    message: input.commitMessage,
    tree: tree.sha,
    parents: [baseSha],
  });

  // The bot branch is always rebuilt from the default branch, so force-update it when it exists.
  let exists = true;
  try {
    await request('GET /repos/{owner}/{repo}/git/ref/{ref}', { ...r, ref: `heads/${input.branch}` });
  } catch (e) {
    if (!isNotFound(e)) throw e;
    exists = false;
  }
  if (exists) {
    await request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', { ...r, ref: `heads/${input.branch}`, sha: commit.sha, force: true });
  } else {
    await request('POST /repos/{owner}/{repo}/git/refs', { ...r, ref: `refs/heads/${input.branch}`, sha: commit.sha });
  }

  const { data: open } = await request('GET /repos/{owner}/{repo}/pulls', { ...r, head: `${r.owner}:${input.branch}`, state: 'open' });
  if (Array.isArray(open) && open.length > 0) {
    const pr = open[0];
    await request('PATCH /repos/{owner}/{repo}/pulls/{pull_number}', { ...r, pull_number: pr.number, title: input.prTitle, body: input.prBody });
    return { changed: true, base, commitSha: commit.sha as string, branch: input.branch, prNumber: pr.number as number, prUrl: pr.html_url as string, reusedPr: true };
  }
  const { data: pr } = await request('POST /repos/{owner}/{repo}/pulls', { ...r, title: input.prTitle, head: input.branch, base, body: input.prBody });
  return { changed: true, base, commitSha: commit.sha as string, branch: input.branch, prNumber: pr.number as number, prUrl: pr.html_url as string, reusedPr: false };
}
