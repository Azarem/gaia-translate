import { App } from 'npm:octokit@4';
import { adminClient, env, userClient } from '../_shared/clients.ts';
import { defaultBranch, parseRepo, publishBundle, readTextFile, type GitHubRequest } from '../_shared/github.ts';
import { bearer, isService } from '../_shared/http.ts';
import { emitBundle, formatManifest, upsertLanguageOption } from '../_shared/lib/shared/index.ts';
import { handle, type Claim } from './handler.ts';

/** Installation-scoped `request` for a repository (the GitHub App must be installed on it). */
async function requestFor(repoFull: string): Promise<GitHubRequest> {
  const app = new App({ appId: env('GITHUB_APP_ID'), privateKey: env('GITHUB_APP_PRIVATE_KEY').replace(/\\n/g, '\n') });
  const { owner, repo } = parseRepo(repoFull);
  const { data } = await app.octokit.request('GET /repos/{owner}/{repo}/installation', { owner, repo });
  const octokit = await app.getInstallationOctokit(data.id);
  return octokit.request.bind(octokit) as unknown as GitHubRequest;
}

const full = (r: { owner: string; repo: string }) => `${r.owner}/${r.repo}`;

Deno.serve((req) =>
  handle(req, {
    authorize: async (r) => {
      // The function only processes jobs that were already queued through the database rules, so any signed-in caller
      // (the web app right after request_publish) or the service role (cron retries) may trigger it.
      if (isService(r, env('SUPABASE_SERVICE_ROLE_KEY'))) return true;
      if (!bearer(r)) return false;
      const { data } = await userClient(r).auth.getUser();
      return Boolean(data.user);
    },
    claim: async (jobId) => {
      const { data, error } = await adminClient().rpc('publish_claim', { p_job: jobId });
      if (error) throw new Error(error.message);
      return (data as Claim | null) ?? null;
    },
    update: async (jobId, patch) => {
      const { error } = await adminClient().rpc('publish_update', { p_job: jobId, p_patch: patch });
      if (error) console.error('publish_update failed', error.message);
    },
    loadCatalog: async (slug) => {
      const db = adminClient();
      const { data: game, error: gameError } = await db.from('games').select('id').eq('slug', slug).single();
      if (gameError || !game) throw new Error(`Unknown game ${slug}`);
      const rows: { key: string; scene: string; actor: string; type: 'string' | 'console' }[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await db.from('catalog_strings').select('key, scene, actor, type').eq('game_id', game.id).order('key').range(from, from + 999);
        if (error) throw new Error(error.message);
        rows.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      return rows;
    },
    emitBundle,
    upsertLanguageOption,
    formatManifest,
    parseRepo,
    github: {
      defaultBranch: async (repo) => defaultBranch(await requestFor(full(repo)), repo),
      readTextFile: async (repo, path, ref) => readTextFile(await requestFor(full(repo)), repo, path, ref),
      publishBundle: async (repo, input) => publishBundle(await requestFor(full(repo)), repo, input),
    },
    saveArtifact: async (jobId, bundle) => {
      const body = JSON.stringify({ hash: bundle.hash, files: bundle.files }, null, 2);
      await adminClient().storage.from('publish-artifacts').upload(`${jobId}/bundle.json`, new Blob([body], { type: 'application/json' }), { upsert: true });
    },
    siteUrl: env('SITE_URL') || 'https://translate.gaia.studio',
  }),
);
