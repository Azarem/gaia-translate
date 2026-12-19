import { createClient, type Session } from '@supabase/supabase-js';
import type { BrowserContext } from '@playwright/test';

export const E2E = {
  url: process.env.E2E_SUPABASE_URL ?? '',
  anonKey: process.env.E2E_SUPABASE_ANON_KEY ?? '',
  serviceKey: process.env.E2E_SUPABASE_SERVICE_KEY ?? '',
};

export const backendAvailable = Boolean(E2E.url && E2E.anonKey && E2E.serviceKey);

/** Users from `supabase/seed/dev_seed.sql`. The collaboration language is created by `ensureCollabLanguage`. */
export const SEED = {
  alice: { id: '11111111-1111-1111-1111-111111111111', email: 'alice@example.test' },
  bob: { id: '22222222-2222-2222-2222-222222222222', email: 'bob@example.test' },
  languageId: '',
  game: 'robotrek',
  code: 'e2e',
};

/** A public language owned by Alice, with Bob as a contributor, so the collaboration tests have somewhere to write. */
export async function ensureCollabLanguage(): Promise<void> {
  const db = admin();
  const { data: game, error: gameError } = await db.from('games').select('id').eq('slug', SEED.game).single();
  if (gameError || !game) throw gameError ?? new Error('No game');
  const { data: existing } = await db.from('languages').select('id').eq('game_id', game.id).eq('code', SEED.code).maybeSingle();
  let id = existing?.id;
  if (!id) {
    const { data, error } = await db
      .from('languages')
      .insert({
        game_id: game.id,
        code: SEED.code,
        name: 'E2E',
        owner_id: SEED.alice.id,
        status: 'active',
        visibility: 'public',
        publish_target: 'lang-e2e',
        became_public_at: new Date().toISOString(),
      })
      .select('id')
      .single();
    if (error || !data) throw error ?? new Error('Could not create the e2e language');
    id = data.id;
  }
  const { error: memberError } = await db.from('language_members').upsert(
    [
      { language_id: id, user_id: SEED.alice.id, role: 'owner', state: 'active' },
      { language_id: id, user_id: SEED.bob.id, role: 'contributor', state: 'active' },
    ],
    { onConflict: 'language_id,user_id' },
  );
  if (memberError) throw memberError;
  SEED.languageId = id;
}

export function admin() {
  return createClient(E2E.url, E2E.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Signs a seeded user in without a password: the admin API mints a magic-link token that is exchanged for a session. */
export async function sessionFor(user: { id: string; email: string }): Promise<Session> {
  const { data: link, error: linkError } = await admin().auth.admin.generateLink({ type: 'magiclink', email: user.email });
  if (linkError || !link.properties) throw linkError ?? new Error('No link generated');
  const client = createClient(E2E.url, E2E.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
  if (error || !data.session) throw error ?? new Error('No session');
  return data.session;
}

/** Makes every page of the context start signed in (same storage key the app's supabase client uses). */
export async function signInContext(context: BrowserContext, session: Session) {
  const key = `sb-${new URL(E2E.url).hostname.split('.')[0]}-auth-token`;
  await context.addInitScript(([k, v]) => window.localStorage.setItem(k!, v!), [key, JSON.stringify(session)]);
}

/** A dialog string whose original text contains plain words, so a small edit passes the control-code checks. */
export async function pickString(): Promise<{ key: string; text: string }> {
  const { data: game } = await admin().from('games').select('id').eq('slug', SEED.game).single();
  const { data, error } = await admin()
    .from('catalog_strings')
    .select('key, us')
    .eq('game_id', game!.id)
    .eq('kind', 'dialog')
    .filter('us', 'match', '[A-Za-z]{4,}')
    .order('key')
    .limit(1)
    .single();
  if (error || !data) throw error ?? new Error('No suitable string in the seeded catalog');
  const text = data.us.replace(/[A-Za-z]{4,}/, 'Zzyzx');
  return { key: data.key, text };
}

/** Removes every variant of a user for a string, so a run starts from a known state. */
export async function clearVariants(userId: string, key: string) {
  await admin().from('variants').delete().eq('language_id', SEED.languageId).eq('string_key', key).eq('author_id', userId);
}
