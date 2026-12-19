/** Supabase clients for Edge Functions (Deno runtime only). */
import { createClient } from 'npm:@supabase/supabase-js@2';

export const env = (name: string): string => Deno.env.get(name) ?? '';

export function adminClient() {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Client that acts as the caller (their JWT), so RLS and auth.uid() apply. */
export function userClient(req: Request) {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
