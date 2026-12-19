import { describe, expect, it, vi } from 'vitest';
import { handle, sign, type WebhookDeps } from './handler.ts';

const SECRET = 's3cret';

async function event(name: string, payload: unknown, secret = SECRET) {
  const body = JSON.stringify(payload);
  return new Request('https://x.test/github-webhook', {
    method: 'POST',
    body,
    headers: { 'X-GitHub-Event': name, 'X-Hub-Signature-256': await sign(secret, body) },
  });
}

const pr = (action: string, merged = false, branch = 'translate/lang-es') => ({
  action,
  repository: { full_name: 'Azarem/RobotrekRetranslated' },
  pull_request: { number: 5, merged, html_url: 'https://github.com/x/y/pull/5', head: { ref: branch } },
});

const deps = (over: Partial<WebhookDeps> = {}): WebhookDeps => ({
  secret: SECRET,
  findJob: async () => ({ id: 'job1', status: 'pr_open' }),
  update: vi.fn(async () => undefined),
  ...over,
});

describe('github-webhook', () => {
  it('rejects bad signatures', async () => {
    const res = await handle(await event('pull_request', pr('closed', true), 'wrong'), deps());
    expect(res.status).toBe(401);
  });
  it('answers ping', async () => {
    expect((await handle(await event('ping', {}), deps())).status).toBe(200);
  });
  it('marks the job merged when the pull request is merged', async () => {
    const d = deps();
    await handle(await event('pull_request', pr('closed', true)), d);
    expect(d.update).toHaveBeenCalledWith('job1', { status: 'merged', pr_url: 'https://github.com/x/y/pull/5' });
  });
  it('closes the job when the pull request is closed without merging', async () => {
    const d = deps();
    await handle(await event('pull_request', pr('closed', false)), d);
    expect(d.update).toHaveBeenCalledWith('job1', { status: 'closed', error: 'pr_closed' });
  });
  it('reopens a closed job', async () => {
    const d = deps({ findJob: async () => ({ id: 'job1', status: 'closed' }) });
    await handle(await event('pull_request', pr('reopened')), d);
    expect(d.update).toHaveBeenCalledWith('job1', { status: 'pr_open', error: null });
  });
  it('ignores pull requests that are not translate branches or have no job', async () => {
    const d = deps();
    await handle(await event('pull_request', pr('closed', true, 'feature/x')), d);
    expect(d.update).not.toHaveBeenCalled();
    const e = deps({ findJob: async () => null });
    await handle(await event('pull_request', pr('closed', true)), e);
    expect(e.update).not.toHaveBeenCalled();
  });
});
