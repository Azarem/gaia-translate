import { isService, json, preflight } from '../_shared/http.ts';
import { renderDigest, type DigestUser } from './render.ts';

export interface DigestDeps {
  serviceKey: string;
  siteUrl: string;
  pending: () => Promise<DigestUser[]>;
  markEmailed: (ids: number[]) => Promise<void>;
  send: (mail: { to: string; subject: string; text: string; html: string }) => Promise<string | null>;
}

/** Called daily by pg_cron. Sends one e-mail per user with unread, not yet e-mailed notifications. */
export async function handle(req: Request, deps: DigestDeps): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (!isService(req, deps.serviceKey)) return json({ error: 'forbidden' }, 403);

  const users = await deps.pending();
  let sent = 0;
  const failed: { user: string; error: string }[] = [];
  for (const user of users) {
    const mail = renderDigest(user, deps.siteUrl);
    const error = await deps.send({ to: user.email, ...mail });
    if (error) {
      failed.push({ user: user.handle, error });
      continue;
    }
    await deps.markEmailed(user.ids);
    sent++;
  }
  return json({ sent, failed });
}
