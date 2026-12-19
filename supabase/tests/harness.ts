/**
 * SQL test harness: runs the real migrations on PGlite (in-process PostgreSQL) with minimal stand-ins for the
 * Supabase-managed pieces (auth schema, roles, realtime.send, vault). Tests act as a user by setting the JWT claim
 * and switching to the `authenticated` role, so RLS and grants are exercised exactly as in production.
 */
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { robotrekSettings } from '../../packages/shared/src/games/robotrek.ts';

const root = path.resolve(import.meta.dirname, '..');

const PRELUDE = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create schema extensions;
create table auth.users (
  id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}'::jsonb,
  raw_app_meta_data jsonb default '{}'::jsonb, created_at timestamptz default now()
);
create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid, provider text, identity_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema realtime;
create table realtime.sent (id serial primary key, topic text, event text, payload jsonb);
create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void
  language sql as $$ insert into realtime.sent (topic, event, payload) values (topic, event, payload) $$;
create schema vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text, secret text);
create function vault.create_secret(secret text, name text default null, description text default '') returns uuid
  language sql as $$ insert into vault.secrets (name, secret) values (name, secret) returning id $$;
create function vault.update_secret(secret_id uuid, new_secret text default null) returns void
  language sql as $$ update vault.secrets set secret = coalesce(new_secret, secret) where id = secret_id $$;
create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
grant usage on schema public, auth, extensions, realtime to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

export interface TestDb {
  db: PGlite;
  /** Runs fn as the given user (null = anon). */
  as<T>(user: string | null, fn: () => Promise<T>): Promise<T>;
  /** Runs fn as service_role. */
  asService<T>(fn: () => Promise<T>): Promise<T>;
  q<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Calls an RPC as a user and returns its single value. */
  rpc<T = unknown>(user: string | null, fn: string, args?: unknown[]): Promise<T>;
  addUser(name: string, opts?: { admin?: boolean }): Promise<string>;
  /** Handle of a user created with addUser. */
  handle(id: string): string;
  gameId: string;
}

let counter = 0;
const handles = new Map<string, string>();
const uuid = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;

export async function createTestDb(): Promise<TestDb> {
  const db = new PGlite({ extensions: { pg_trgm } });
  await db.exec(PRELUDE);
  // Migration 0001 creates pg_trgm itself; PGlite loads it from the bundled contrib.
  const dir = path.join(root, 'migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    try {
      await db.exec(readFileSync(path.join(dir, f), 'utf8'));
    } catch (e) {
      throw new Error(`migration ${f} failed: ${(e as Error).message}`);
    }
  }

  const t: TestDb = {
    db,
    gameId: '',
    async as(user, fn) {
      await db.exec(`select set_config('request.jwt.claim.sub', '${user ?? ''}', false); set role ${user ? 'authenticated' : 'anon'};`);
      try {
        return await fn();
      } finally {
        await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
      }
    },
    async asService(fn) {
      await db.exec('set role service_role');
      try {
        return await fn();
      } finally {
        await db.exec('reset role');
      }
    },
    async q(sql, params) {
      return (await db.query(sql, params)).rows as never;
    },
    async rpc(user, fn, args = []) {
      const ph = args.map((_, i) => `$${i + 1}`).join(', ');
      return t.as(user, async () => {
        const r = await db.query<Record<string, unknown>>(`select public.${fn}(${ph}) as r`, args);
        return r.rows[0]!.r as never;
      });
    },
    handle: (id) => handles.get(id)!,
    async addUser(name, opts) {
      const id = uuid();
      const handle = `${name.toLowerCase()}${counter}`;
      handles.set(id, handle);
      await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `${handle}@example.test`, JSON.stringify({ name })]);
      await db.query(`update public.profiles set handle = $2, display_name = $3 where id = $1`, [id, handle, name]);
      await db.query(`update public.profile_settings set onboarded = true where user_id = $1`, [id]);
      if (opts?.admin) await db.query(`update public.profiles set role = 'admin' where id = $1`, [id]);
      return id;
    },
  };

  // Game + a small catalog that exercises headers, terminators, variables and palettes.
  const g = await db.query<{ id: string }>(
    `insert into public.games (slug, name, repo, settings) values ('robotrek', 'Robotrek', 'Azarem/RobotrekRetranslated', $1) returning id`,
    [JSON.stringify(robotrekSettings)],
  );
  t.gameId = g.rows[0]!.id;
  const strings: [string, string, string][] = [
    ['string_000001', 'Chapter 0', '[DEF]Hello there, [NAM:0]![END]'],
    ['string_000002', 'Chapter 0', '[DEF]The robot is broken.[NXT]Please repair it.[END]'],
    ['string_000003', 'Chapter 1', '[DEF]Welcome to the town.[END]'],
    ['string_000004', 'Chapter 1', '[DEF]Hello there, friend.[END]'],
  ];
  for (const [key, chapter, us] of strings) {
    await db.query(
      `insert into public.catalog_strings (game_id, key, scene, chapter, kind, actor, us) values ($1, $2, 'town', $3, 'dialog', 'actor_000001', $4)`,
      [t.gameId, key, chapter, us],
    );
  }
  return t;
}

/** Creates a public active language owned by `owner`. */
export async function newLanguage(t: TestDb, owner: string, code = 'xx', visibility: 'public' | 'private' = 'public'): Promise<string> {
  const id = await t.rpc<string>(owner, 'create_language', ['robotrek', code, `Language ${code}`, null, '', null]);
  if (visibility === 'public') await t.rpc(owner, 'update_language', [id, JSON.stringify({ visibility: 'public' }), null]);
  return id;
}
