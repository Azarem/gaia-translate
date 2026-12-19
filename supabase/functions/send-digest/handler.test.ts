import { describe, expect, it, vi } from 'vitest';
import { handle, type DigestDeps } from './handler.ts';
import { renderDigest, type DigestUser } from './render.ts';

const user = (over: Partial<DigestUser> = {}): DigestUser => ({
  user_id: 'u1',
  email: 'a@example.com',
  handle: 'alice',
  display_name: 'Alice <script>',
  ids: [1, 2],
  items: [
    { type: 'variant_selected', payload: { key: '05A5B2' }, created_at: '2026-12-16T00:00:00Z' },
    { type: 'comment_reply', payload: { key: '05A5B3' }, created_at: '2026-12-16T00:00:00Z' },
  ],
  ...over,
});

const req = (key: string) => new Request('https://x.test/send-digest', { method: 'POST', headers: { Authorization: `Bearer ${key}` } });
const deps = (over: Partial<DigestDeps> = {}): DigestDeps => ({
  serviceKey: 'secret',
  siteUrl: 'https://translate.example/',
  pending: async () => [user()],
  markEmailed: vi.fn(async () => undefined),
  send: vi.fn(async () => null),
  ...over,
});

describe('send-digest', () => {
  it('only accepts the service role key', async () => {
    expect((await handle(req('nope'), deps())).status).toBe(403);
  });
  it('sends one e-mail per user and marks the notifications', async () => {
    const d = deps();
    const res = await handle(req('secret'), d);
    expect(await res.json()).toEqual({ sent: 1, failed: [] });
    expect(d.markEmailed).toHaveBeenCalledWith([1, 2]);
  });
  it('keeps notifications for retry when sending fails', async () => {
    const d = deps({ send: async () => 'smtp down' });
    const body = (await (await handle(req('secret'), d)).json()) as { sent: number; failed: unknown[] };
    expect(body.sent).toBe(0);
    expect(body.failed).toHaveLength(1);
    expect(d.markEmailed).not.toHaveBeenCalled();
  });
  it('escapes user content in HTML and links to the site', () => {
    const mail = renderDigest(user(), 'https://translate.example/');
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('https://translate.example/notifications');
    expect(mail.subject).toBe('2 new notifications on Gaia Translate');
  });
});
