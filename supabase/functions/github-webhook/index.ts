import { adminClient, env } from '../_shared/clients.ts';
import { handle } from './handler.ts';

Deno.serve((req) =>
  handle(req, {
    secret: env('GITHUB_WEBHOOK_SECRET'),
    findJob: async ({ repo, branch, prNumber }) => {
      const db = adminClient();
      const { data } = await db
        .from('publish_jobs')
        .select('id, status, languages!inner(games!inner(repo))')
        .eq('branch', branch)
        .eq('pr_number', prNumber)
        .in('status', ['pr_open', 'closed'])
        .order('created_at', { ascending: false })
        .limit(5);
      const hit = (data ?? []).find((j) => (j as unknown as { languages: { games: { repo: string } } }).languages.games.repo.toLowerCase() === repo.toLowerCase());
      return hit ? { id: hit.id as string, status: hit.status as string } : null;
    },
    update: async (jobId, patch) => {
      const { error } = await adminClient().rpc('publish_update', { p_job: jobId, p_patch: patch });
      if (error) throw new Error(error.message);
    },
  }),
);
