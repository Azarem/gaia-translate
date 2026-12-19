import { describe, expect, it, vi } from 'vitest';
import { handle, type DispatchDeps, type PostResult } from './handler.ts';
import { escapeDiscord } from '../_shared/discord.ts';
import { renderEvent, type OutboxItem } from './render.ts';

const KEY = 'service-key';
const req = (key = KEY) => new Request('https://x.test/discord-dispatch', { method: 'POST', headers: { Authorization: `Bearer ${key}` } });
const LANG = { id: 'l', code: 'es', name: 'Spanish', game: 'robotrek' };

let nextId = 1;
const item = (over: Partial<OutboxItem> = {}): OutboxItem => ({
  id: nextId++,
  integration_id: 'i1',
  scope: 'language',
  label: null,
  event_type: 'variant_created',
  payload: { type: 'variant_created', data: { key: '000010' }, language: LANG, actor: { handle: 'ana', display_name: 'Ana' } },
  attempts: 1,
  created_at: '2026-12-16T12:00:00Z',
  webhook: 'https://discord.com/api/webhooks/1/abc',
  ...over,
});

type Body = { allowed_mentions: unknown; embeds: unknown[] };

function setup(items: OutboxItem[], posts: PostResult[] = []) {
  const reported: Parameters<DispatchDeps['report']>[0][] = [];
  const post = vi.fn(async (_webhook: string, _body: Body): Promise<PostResult> => posts.shift() ?? { status: 204 });
  const deps: DispatchDeps = {
    serviceKey: KEY,
    siteUrl: 'https://translate.gaia.studio',
    pending: async () => items,
    report: async (r) => void reported.push(r),
    post: post as DispatchDeps['post'],
    sleep: async () => undefined,
  };
  return { deps, post, reported };
}

describe('discord-dispatch', () => {
  it('requires the service key', async () => {
    expect((await handle(req('nope'), setup([]).deps)).status).toBe(403);
  });

  it('batches events of one integration into messages of up to ten embeds', async () => {
    const { deps, post, reported } = setup(Array.from({ length: 12 }, () => item()));
    await handle(req(), deps);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[0]![1].embeds).toHaveLength(10);
    expect(reported[0]).toHaveLength(12);
    expect(reported[0]!.every((r) => r.ok)).toBe(true);
  });

  it('posts to each integration separately and never allows mentions', async () => {
    const { deps, post } = setup([item(), item({ integration_id: 'i2', webhook: 'https://discord.com/api/webhooks/2/def' })]);
    await handle(req(), deps);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[0]![1].allowed_mentions).toEqual({ parse: [] });
  });

  it('stops a rate limited webhook and reports the remaining events for retry', async () => {
    const { deps, post, reported } = setup(
      Array.from({ length: 25 }, () => item()),
      [{ status: 204 }, { status: 429, retryAfterS: 2.2 }],
    );
    await handle(req(), deps);
    expect(post).toHaveBeenCalledTimes(2);
    const r = reported[0]!;
    expect(r.slice(0, 10).every((x) => x.ok)).toBe(true);
    expect(r.slice(10, 20).every((x) => !x.ok && x.retry_after_s === 3 && !x.fatal)).toBe(true);
    expect(r.slice(20).every((x) => !x.ok && x.retry_after_s === 3)).toBe(true);
  });

  it('marks dead webhooks fatal and keeps other integrations going', async () => {
    const items = [item(), item({ integration_id: 'i2', webhook: 'https://discord.com/api/webhooks/2/def' })];
    const { deps, reported } = setup(items, [{ status: 404 }, { status: 204 }]);
    await handle(req(), deps);
    expect(reported[0]).toEqual([expect.objectContaining({ ok: false, fatal: true }), { id: items[1]!.id, ok: true }]);
  });

  it('retries transient failures without disabling the integration', async () => {
    const { deps, reported } = setup([item()], [{ status: 503 }]);
    await handle(req(), deps);
    expect(reported[0]![0]).toMatchObject({ ok: false, fatal: false });
  });

  it('defers everything once the time budget is used up', async () => {
    let t = 0;
    const { deps, post, reported } = setup(Array.from({ length: 20 }, () => item()));
    deps.budgetMs = 1000;
    deps.now = () => (t += 600);
    await handle(req(), deps);
    expect(post.mock.calls.length).toBeLessThan(2);
    expect(reported[0]!.some((r) => !r.ok && r.error === 'deferred')).toBe(true);
  });
});

describe('renderEvent', () => {
  const site = 'https://translate.gaia.studio/';
  it('links to the string and escapes user supplied names', () => {
    const e = renderEvent(item({ payload: { data: { key: '000010' }, language: { ...LANG, name: '*Evil* @everyone' }, actor: { handle: 'a', display_name: '[x](http://evil)' } } }), site);
    expect(e.url).toBe('https://translate.gaia.studio/g/robotrek/es/s/000010');
    expect(e.title).not.toContain('@everyone');
    expect(e.description).toContain('\\[x\\]\\(http://evil\\)');
  });
  it('renders milestones, publishing and test events', () => {
    expect(renderEvent(item({ event_type: 'milestone', payload: { data: { pct: 50 }, language: LANG } }), site).title).toBe('Spanish is 50% translated');
    expect(renderEvent(item({ event_type: 'publish_pr_opened', payload: { data: { pr_url: 'https://github.com/o/r/pull/5', count: 10 }, language: LANG } }), site).url).toBe('https://github.com/o/r/pull/5');
    expect(renderEvent(item({ event_type: 'test', payload: { data: {} } }), site).title).toContain('connected');
  });
  it('falls back gracefully for unknown events', () => {
    expect(renderEvent(item({ event_type: 'something_new' }), site).title).toContain('something new');
  });
  it('escapes markdown', () => {
    expect(escapeDiscord('a_b*c')).toBe('a\\_b\\*c');
  });
});
