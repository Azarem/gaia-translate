import type { BundleResult, BundleTemplates, ModuleManifest, TemplateSpec } from '../_shared/lib/shared/index.ts';
import type { PublishInput, PublishOutcome, RepoRef } from '../_shared/github.ts';
import { json, preflight } from '../_shared/http.ts';

export interface Claim {
  job: { id: string; requested_by: string | null; stats: { count?: number; total?: number; note?: string | null } };
  snapshot: {
    code: string;
    name: string;
    native_name: string | null;
    target: string;
    winners: { key: string; text: string; variant_id: string; credit: string | null }[];
    /** The set's template list (its own or the original one); absent in jobs queued before templates existed. */
    templates?: string[];
  };
  game: { slug: string; repo: string; modules_path: string; templates?: TemplateSpec | null };
  language: { id: string; code: string; name: string; publish_target: string };
}

export interface PublishPatch {
  status?: 'running' | 'pr_open' | 'closed' | 'failed';
  bundle_hash?: string;
  branch?: string;
  pr_number?: number;
  pr_url?: string;
  commit_sha?: string;
  error?: string | null;
  stats?: Record<string, unknown>;
}

export interface PublishDeps {
  /** True when the caller is allowed to trigger processing (service role or a signed-in user). */
  authorize: (req: Request) => Promise<boolean>;
  claim: (jobId: string) => Promise<Claim | null>;
  update: (jobId: string, patch: PublishPatch) => Promise<void>;
  loadCatalog: (gameSlug: string) => Promise<{ key: string; scene: string; actor: string }[]>;
  emitBundle: (
    language: { code: string; name: string; nativeName?: string; game: string },
    catalog: { key: string; scene: string; actor: string; type?: 'string' | 'console' }[],
    winners: { key: string; text: string; author?: string }[],
    templates?: BundleTemplates,
  ) => Promise<BundleResult>;
  upsertLanguageOption: (manifest: ModuleManifest, option: { name: string; module: string; description?: string }) => ModuleManifest;
  formatManifest: (manifest: ModuleManifest) => string;
  github: {
    readTextFile: (repo: RepoRef, path: string, ref: string) => Promise<string | null>;
    defaultBranch: (repo: RepoRef) => Promise<string>;
    publishBundle: (repo: RepoRef, input: PublishInput) => Promise<PublishOutcome>;
  };
  parseRepo: (full: string) => RepoRef;
  saveArtifact: (jobId: string, bundle: BundleResult) => Promise<void>;
  siteUrl: string;
}

export function prBody(claim: Claim, bundle: BundleResult, siteUrl: string): string {
  const url = `${siteUrl.replace(/\/$/, '')}/g/${claim.game.slug}/${claim.language.code}`;
  const note = claim.job.stats.note ? `\n> ${claim.job.stats.note.replace(/\n/g, '\n> ')}\n` : '';
  const credits = bundle.credits.length ? `\n**Contributors:** ${bundle.credits.join(', ')}\n` : '';
  return [
    `Publishes **${claim.language.name}** (\`${claim.language.code}\`) from [Gaia Translate](${url}).`,
    note,
    `- Strings: ${bundle.count} of ${bundle.total}`,
    `- Module: \`${claim.language.publish_target}\``,
    `- Bundle hash: \`${bundle.hash.slice(0, 16)}\``,
    credits,
    'This pull request is generated. Please do not edit the files by hand: change the translations on the site and publish again, which refreshes this pull request.',
  ].join('\n');
}

/** The module every build applies; a set that publishes to it is the game's reference text. */
export const BASE_MODULE = 'base';

/** Processes one queued publish job: bundle the snapshot, push it to the game repository and open a pull request. */
export async function handle(req: Request, deps: PublishDeps): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (!(await deps.authorize(req))) return json({ error: 'forbidden' }, 403);

  const body = (await req.json().catch(() => null)) as { job_id?: string } | null;
  const jobId = body?.job_id;
  if (!jobId || !/^[0-9a-f-]{36}$/i.test(jobId)) return json({ error: 'job_id_required' }, 400);

  const claim = await deps.claim(jobId);
  if (!claim) return json({ skipped: true });

  try {
    const { game, snapshot, language } = claim;
    const target = language.publish_target;
    const repo = deps.parseRepo(game.repo);
    const catalog = await deps.loadCatalog(game.slug);
    const bundle = await deps.emitBundle(
      { code: snapshot.code, name: snapshot.name, nativeName: snapshot.native_name ?? undefined, game: game.slug },
      catalog,
      snapshot.winners.map((w) => ({ key: w.key, text: w.text, author: w.credit ?? undefined })),
      game.templates && snapshot.templates?.length ? { spec: game.templates, texts: snapshot.templates } : undefined,
    );

    // Bundles are emitted under `lang-<code>/`; an admin-chosen publish target renames the directory.
    const emitted = `lang-${snapshot.code.toLowerCase()}`;
    const root = game.modules_path.replace(/^\/+|\/+$/g, '');
    const files = bundle.files.map((f) => ({
      path: `${root}/${target}${f.path.slice(emitted.length)}`,
      content: f.content,
    }));

    const baseBranch = await deps.github.defaultBranch(repo);
    const manifestPath = `${root}/manifest.json`;
    const manifestText = await deps.github.readTextFile(repo, manifestPath, baseBranch);
    // `base` is always applied, so it is never an option of the manifest.
    if (manifestText && target !== BASE_MODULE) {
      const manifest = JSON.parse(manifestText) as ModuleManifest;
      const optionName = snapshot.native_name && snapshot.native_name !== snapshot.name ? `${snapshot.name} (${snapshot.native_name})` : snapshot.name;
      files.push({
        path: manifestPath,
        content: deps.formatManifest(deps.upsertLanguageOption(manifest, { name: optionName, module: target, description: `Community translation (${bundle.count} strings).` })),
      });
    }

    await deps.saveArtifact(jobId, bundle).catch(() => undefined);

    const outcome = await deps.github.publishBundle(repo, {
      branch: `translate/${target}`,
      replaceDirs: [`${root}/${target}`],
      files,
      commitMessage: `Update ${snapshot.name} (${snapshot.code}) language module`,
      prTitle: `Language: ${snapshot.name} (${snapshot.code})`,
      prBody: prBody(claim, bundle, deps.siteUrl),
    });

    if (!outcome.changed) {
      await deps.update(jobId, { status: 'closed', bundle_hash: bundle.hash, error: 'no_changes' });
      return json({ ok: true, changed: false });
    }
    await deps.update(jobId, {
      status: 'pr_open',
      bundle_hash: bundle.hash,
      branch: outcome.branch,
      pr_number: outcome.prNumber,
      pr_url: outcome.prUrl,
      commit_sha: outcome.commitSha,
      error: null,
    });
    return json({ ok: true, changed: true, pr: outcome.prUrl });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await deps.update(jobId, { status: 'failed', error: message.slice(0, 500) });
    return json({ error: 'publish_failed', detail: message }, 500);
  }
}
