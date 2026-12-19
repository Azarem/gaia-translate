import { adminClient, env } from '../_shared/clients.ts';
import { handle } from './handler.ts';
import type { OutboxItem } from './render.ts';

Deno.serve((req) =>
  handle(req, {
    serviceKey: env('SUPABASE_SERVICE_ROLE_KEY'),
    siteUrl: env('SITE_URL') || 'https://translate.gaia.studio',
    pending: async () => {
      const { data, error } = await adminClient().rpc('discord_pending', { p_limit: 100 });
      if (error) throw new Error(error.message);
      return (data ?? []) as OutboxItem[];
    },
    report: async (results) => {
      const { error } = await adminClient().rpc('discord_report', { p_results: results });
      if (error) throw new Error(error.message);
    },
    post: async (webhook, body) => {
      const res = await fetch(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (res.ok) return { status: res.status };
      const text = await res.text();
      let retryAfterS: number | undefined;
      if (res.status === 429) {
        retryAfterS = Number(res.headers.get('Retry-After')) || undefined;
        try {
          retryAfterS = Number((JSON.parse(text) as { retry_after?: number }).retry_after) || retryAfterS;
        } catch {
          // keep the header value
        }
      }
      return { status: res.status, retryAfterS, error: `Discord ${res.status}: ${text.slice(0, 200)}` };
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }),
);
