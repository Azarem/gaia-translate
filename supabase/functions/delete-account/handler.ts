import { json, preflight } from '../_shared/http.ts';

export interface DeleteAccountDeps {
  /** Resolves the caller from the Authorization header. */
  getUser: (req: Request) => Promise<{ id: string } | null>;
  /** Calls public.anonymize_user (service role). */
  anonymize: (userId: string) => Promise<string | null>;
  deleteAuthUser: (userId: string) => Promise<string | null>;
}

/** Deletes the caller's login and anonymises their contributions. The request must confirm with {"confirm":"DELETE"}. */
export async function handle(req: Request, deps: DeleteAccountDeps): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const user = await deps.getUser(req);
  if (!user) return json({ error: 'not_authenticated' }, 401);

  const body = (await req.json().catch(() => null)) as { confirm?: string } | null;
  if (body?.confirm !== 'DELETE') return json({ error: 'confirmation_required' }, 400);

  const anonymizeError = await deps.anonymize(user.id);
  if (anonymizeError) return json({ error: 'anonymize_failed', detail: anonymizeError }, 500);
  const authError = await deps.deleteAuthUser(user.id);
  if (authError) return json({ error: 'auth_delete_failed', detail: authError }, 500);
  return json({ ok: true });
}
