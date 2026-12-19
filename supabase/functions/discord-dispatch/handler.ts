import { isService, json, preflight } from '../_shared/http.ts';
import { renderEvent, type Embed, type OutboxItem } from './render.ts';

export interface PostResult {
  status: number;
  /** Seconds to wait, from the 429 body or Retry-After header. */
  retryAfterS?: number;
  error?: string;
}

export interface DispatchResult {
  id: number;
  ok: boolean;
  retry_after_s?: number;
  error?: string;
  fatal?: boolean;
}

export interface DispatchDeps {
  serviceKey: string;
  siteUrl: string;
  pending: () => Promise<OutboxItem[]>;
  report: (results: DispatchResult[]) => Promise<void>;
  post: (webhook: string, body: { username: string; allowed_mentions: { parse: never[] }; embeds: Embed[] }) => Promise<PostResult>;
  sleep: (ms: number) => Promise<void>;
  /** Stop starting new posts after this many milliseconds (leased rows come back after 2 minutes). */
  budgetMs?: number;
  now?: () => number;
}

const EMBEDS_PER_MESSAGE = 10;
const GAP_MS = 400;

/** Webhook statuses that mean the URL itself is dead: disable the integration instead of retrying. */
const FATAL = new Set([401, 403, 404]);

/**
 * Drains the Discord outbox: events of one integration are batched into messages of up to 10 embeds, posts to
 * one webhook are spaced out, and a 429 or outage stops that webhook until the next run.
 */
export async function handle(req: Request, deps: DispatchDeps): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (!isService(req, deps.serviceKey)) return json({ error: 'forbidden' }, 403);

  const now = deps.now ?? Date.now;
  const started = now();
  const budget = deps.budgetMs ?? 45_000;
  const items = await deps.pending();

  const byIntegration = new Map<string, OutboxItem[]>();
  for (const item of items) byIntegration.set(item.integration_id, [...(byIntegration.get(item.integration_id) ?? []), item]);

  const results: DispatchResult[] = [];
  let sent = 0;

  for (const group of byIntegration.values()) {
    const webhook = group[0]!.webhook;
    let blocked: DispatchResult | null = null;
    for (let i = 0; i < group.length; i += EMBEDS_PER_MESSAGE) {
      const chunk = group.slice(i, i + EMBEDS_PER_MESSAGE);
      if (blocked || now() - started > budget) {
        // Not attempted: report a short retry so they are picked up by the next run.
        for (const item of chunk) results.push({ id: item.id, ok: false, retry_after_s: blocked?.retry_after_s ?? 30, error: blocked?.error ?? 'deferred' });
        continue;
      }
      let res: PostResult;
      try {
        res = await deps.post(webhook, {
          username: 'Gaia Translate',
          allowed_mentions: { parse: [] },
          embeds: chunk.map((c) => renderEvent(c, deps.siteUrl)),
        });
      } catch (e) {
        res = { status: 0, error: e instanceof Error ? e.message : String(e) };
      }
      if (res.status >= 200 && res.status < 300) {
        sent += chunk.length;
        for (const item of chunk) results.push({ id: item.id, ok: true });
        if (i + EMBEDS_PER_MESSAGE < group.length) await deps.sleep(GAP_MS);
        continue;
      }
      const failure: DispatchResult = {
        id: 0,
        ok: false,
        error: res.error ?? `Discord responded ${res.status}`,
        retry_after_s: res.status === 429 ? Math.max(1, Math.ceil(res.retryAfterS ?? 5)) : undefined,
        fatal: FATAL.has(res.status),
      };
      if (res.status === 429 || res.status >= 500 || res.status === 0) blocked = failure;
      for (const item of chunk) results.push({ ...failure, id: item.id });
    }
  }

  if (results.length > 0) await deps.report(results);
  return json({ items: items.length, sent, failed: results.filter((r) => !r.ok).length });
}
