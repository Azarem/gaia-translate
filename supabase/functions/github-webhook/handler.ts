import { json, safeEqual } from '../_shared/http.ts';

export interface WebhookDeps {
  secret: string;
  /** Finds the publish job whose pull request this event is about. */
  findJob: (q: { repo: string; branch: string; prNumber: number }) => Promise<{ id: string; status: string } | null>;
  update: (jobId: string, patch: { status: 'merged' | 'closed' | 'pr_open'; error?: string | null; pr_url?: string }) => Promise<void>;
}

async function hmacHex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sign(secret: string, payload: string): Promise<string> {
  return `sha256=${await hmacHex(secret, payload)}`;
}

interface PullRequestEvent {
  action: string;
  repository?: { full_name?: string };
  pull_request?: { number: number; merged?: boolean; html_url?: string; head?: { ref?: string } };
}

/** GitHub webhook: keeps publish jobs in sync with the state of their pull request. */
export async function handle(req: Request, deps: WebhookDeps): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const body = await req.text();
  const given = req.headers.get('X-Hub-Signature-256') ?? '';
  if (!deps.secret || !safeEqual(given, await sign(deps.secret, body))) return json({ error: 'bad_signature' }, 401);

  const event = req.headers.get('X-GitHub-Event');
  if (event === 'ping') return json({ ok: true });
  if (event !== 'pull_request') return json({ ignored: event });

  let payload: PullRequestEvent;
  try {
    payload = JSON.parse(body) as PullRequestEvent;
  } catch {
    return json({ error: 'bad_json' }, 400);
  }
  const pr = payload.pull_request;
  const repo = payload.repository?.full_name;
  const branch = pr?.head?.ref;
  if (!pr || !repo || !branch || !branch.startsWith('translate/')) return json({ ignored: 'not a translate branch' });

  const job = await deps.findJob({ repo, branch, prNumber: pr.number });
  if (!job) return json({ ignored: 'no job' });

  if (payload.action === 'closed') {
    if (pr.merged) await deps.update(job.id, { status: 'merged', pr_url: pr.html_url });
    else await deps.update(job.id, { status: 'closed', error: 'pr_closed' });
    return json({ ok: true, status: pr.merged ? 'merged' : 'closed' });
  }
  if (payload.action === 'reopened' && job.status === 'closed') {
    await deps.update(job.id, { status: 'pr_open', error: null });
    return json({ ok: true, status: 'pr_open' });
  }
  return json({ ignored: payload.action });
}
