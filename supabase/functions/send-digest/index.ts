import { adminClient, env } from '../_shared/clients.ts';
import { handle } from './handler.ts';
import type { DigestUser } from './render.ts';

Deno.serve((req) =>
  handle(req, {
    serviceKey: env('SUPABASE_SERVICE_ROLE_KEY'),
    siteUrl: env('SITE_URL') || 'https://translate.gaia.studio',
    pending: async () => {
      const { data, error } = await adminClient().rpc('email_digest_pending', { p_limit: 200 });
      if (error) throw new Error(error.message);
      return (data ?? []) as DigestUser[];
    },
    markEmailed: async (ids) => {
      await adminClient().rpc('email_digest_mark', { p_ids: ids });
    },
    send: async ({ to, subject, text, html }) => {
      const key = env('RESEND_API_KEY');
      if (!key) return 'RESEND_API_KEY is not configured';
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: env('DIGEST_FROM') || 'Gaia Translate <notifications@gaia.studio>', to, subject, text, html }),
      });
      return res.ok ? null : `Resend ${res.status}: ${(await res.text()).slice(0, 200)}`;
    },
  }),
);
