/**
 * Clears a Gaia Translate database, applies every migration in supabase/migrations and re-applies the seeds.
 *
 *   npm run db:reseed                                        # local Docker stack (npm run db:start)
 *   npm run db:reseed -- --db-url <connection string>        # hosted project (or set DB_URL)
 *   npm run db:reseed -- --admin-email you@example.com       # hosted: make that account admin again
 *   npm run db:reseed -- --delete-users                      # hosted: also delete every account
 *   npm run db:reseed -- --yes                               # skip the confirmation
 *
 * Local: `supabase db reset` with every seed of supabase/config.toml, including the dev users of dev_seed.sql.
 * Hosted: `supabase db reset --remote=<url> --no-seed`, then only the Robotrek seeds (catalog, base languages,
 * GaiaLabs Retranslation) through psql. Never dev_seed.sql.
 *
 * WARNING: a reset deletes everything in the public schema: languages and their teams, variants, votes, comments,
 * publish jobs, Discord links and activity. The Supabase CLI may also clear the accounts (auth.users); any account that
 * survives gets a fresh profile, and --admin-email makes it an admin again (otherwise sign in again and run the admin
 * update of docs/infra-setup.md). Back up first if anything in the database matters (Database > Backups).
 *
 * The hosted mode needs the PostgreSQL client (`psql`, e.g. `winget install -e --id PostgreSQL.PostgreSQL.17`), not
 * `npx psql`. It is found on PATH or in a standard PostgreSQL install folder.
 */
import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';

const root = path.resolve(import.meta.dirname, '..');
const SEEDS = ['seed/robotrek_catalog.sql', 'seed/robotrek_base.sql', 'seed/robotrek_en.sql'];

const { values: args } = parseArgs({
  options: {
    'db-url': { type: 'string' },
    'admin-email': { type: 'string' },
    'delete-users': { type: 'boolean', default: false },
    yes: { type: 'boolean', short: 'y', default: false },
  },
});
const dbUrl = args['db-url'] ?? process.env.DB_URL ?? '';

function step(what: string) {
  console.log(`\x1b[36m==> ${what}\x1b[0m`);
}

/** Runs a command, streaming its output, and stops the script when it fails. Returns stdout when `capture` is set. */
function run(what: string, cmd: string, argv: string[], opts: { input?: string; capture?: boolean } = {}): string {
  step(what);
  const options: SpawnSyncOptions = {
    cwd: root,
    input: opts.input,
    stdio: [opts.input === undefined ? 'inherit' : 'pipe', opts.capture ? 'pipe' : 'inherit', 'inherit'],
    env: { ...process.env, PGCLIENTENCODING: 'UTF8' },
    encoding: 'utf8',
    // npx is a .cmd shim on Windows.
    shell: cmd === 'npx' && process.platform === 'win32',
  };
  const res = spawnSync(cmd, argv, options);
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  if (res.status !== 0) {
    console.error(`${what} failed (exit code ${res.status}).`);
    process.exit(1);
  }
  return (res.stdout as string | null) ?? '';
}

async function confirm(question: string, expected: string): Promise<boolean> {
  if (args.yes) return true;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(question);
  rl.close();
  return answer.trim() === expected;
}

/** `psql` from PATH, else from a standard PostgreSQL install folder (installers do not always add it to PATH). */
function findPsql(): string {
  const probe = spawnSync('psql', ['--version'], { encoding: 'utf8' });
  if (!probe.error && probe.status === 0) return 'psql';
  if (process.platform === 'win32') {
    const bases = [process.env.ProgramW6432, process.env.ProgramFiles, 'C:\\Program Files'].filter((x): x is string => Boolean(x));
    for (const base of new Set(bases)) {
      const dir = path.join(base, 'PostgreSQL');
      if (!existsSync(dir)) continue;
      const versions = readdirSync(dir).sort((a, b) => Number(b) - Number(a));
      for (const v of versions) {
        const exe = path.join(dir, v, 'bin', 'psql.exe');
        if (existsSync(exe)) return exe;
      }
    }
  }
  console.error('psql was not found. Install the PostgreSQL client (winget install -e --id PostgreSQL.PostgreSQL.17). Do not use npx psql.');
  process.exit(1);
}

/** Accounts that survived the reset lost their profile rows: recreate them the way sign-up does (handle_new_user). */
const RECREATE_PROFILES = `
do $$
declare
  u record;
  v_meta jsonb;
  v_base text;
  v_handle text;
begin
  for u in select * from auth.users x where not exists (select 1 from public.profiles p where p.id = x.id) loop
    v_meta := coalesce(u.raw_user_meta_data, '{}'::jsonb);
    v_base := trim(both '_' from lower(regexp_replace(coalesce(nullif(v_meta ->> 'user_name', ''), nullif(v_meta ->> 'preferred_username', ''),
      nullif(v_meta ->> 'name', ''), nullif(split_part(coalesce(u.email, ''), '@', 1), ''), 'translator'), '[^a-zA-Z0-9_]+', '_', 'g')));
    if char_length(v_base) < 3 then v_base := v_base || 'user'; end if;
    v_handle := left(v_base, 20);
    while exists (select 1 from public.profiles where handle = v_handle) loop
      v_handle := left(v_base, 19) || (floor(random() * 9000) + 1000)::integer::text;
    end loop;
    insert into public.profiles (id, handle, display_name, avatar_url)
    values (u.id, v_handle, left(coalesce(nullif(v_meta ->> 'full_name', ''), nullif(v_meta ->> 'name', ''), v_handle), 40),
            coalesce(v_meta ->> 'avatar_url', v_meta ->> 'picture'));
    insert into public.profile_settings (user_id) values (u.id) on conflict do nothing;
  end loop;
end;
$$;
`;

const SUMMARY = `
select (select count(*) from public.catalog_strings) as catalog_strings,
       (select string_agg(code || coalesce(' -> ' || publish_target, ''), ', ' order by sort_order, code) from public.languages) as languages,
       (select count(*) from public.profiles) as profiles,
       (select count(*) from vault.secrets where name in ('project_url', 'service_role_key')) as vault_secrets;
`;

const quote = (v: string) => `'${v.replace(/'/g, "''")}'`;

async function main() {
  for (const s of SEEDS) if (!existsSync(path.join(root, 'supabase', s))) throw new Error(`Missing supabase/${s}`);

  if (!dbUrl) {
    if (!(await confirm('Reset the LOCAL database (all data, dev users re-seeded)? Type yes: ', 'yes'))) return console.log('Cancelled.');
    run('Resetting the local database (migrations + all seeds)', 'npx', ['supabase', 'db', 'reset']);
    console.log('Done. Dev users: alice@example.test, bob@example.test, carol@example.test (admin).');
    return;
  }

  const psql = findPsql();
  const host = new URL(dbUrl.replace(/^postgres(ql)?:/, 'http:')).hostname;
  console.log(`\x1b[33mThis wipes every language, variant, vote and comment on ${host}.${args['delete-users'] ? ' It also deletes every account.' : ''}\x1b[0m`);
  if (!(await confirm(`Type the host name (${host}) to continue: `, host))) return console.log('Cancelled.');

  if (args['delete-users']) run('Deleting accounts', psql, ['-v', 'ON_ERROR_STOP=1', '-q', dbUrl, '-c', 'delete from auth.users;']);
  run('Resetting the database and applying all migrations', 'npx', ['supabase', 'db', 'reset', `--remote=${dbUrl}`, '--no-seed', '--yes']);
  for (const s of SEEDS) run(`Seeding supabase/${s}`, psql, ['-v', 'ON_ERROR_STOP=1', '-q', dbUrl, '-f', path.join('supabase', s)]);
  run('Recreating profiles of existing accounts', psql, ['-v', 'ON_ERROR_STOP=1', '-q', dbUrl], { input: RECREATE_PROFILES });

  const admin = args['admin-email'];
  if (admin) {
    const sql = `update public.profiles p set role = 'admin' from auth.users u where u.id = p.id and lower(u.email) = lower(${quote(admin)}) returning p.handle;`;
    const out = run(`Making ${admin} an admin`, psql, ['-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', dbUrl, '-c', sql], { capture: true });
    const handle = out.split(/\r?\n/).find((l) => l.trim() && !l.startsWith('UPDATE'));
    if (handle) console.log(`${admin} is admin (@${handle.trim()}).`);
    else console.log(`\x1b[33mNo account with ${admin} is left: sign in again, then run the admin update in docs/infra-setup.md (section 1, step 7).\x1b[0m`);
  }

  run('Checking the result', psql, ['-v', 'ON_ERROR_STOP=1', dbUrl, '-c', SUMMARY]);
  console.log('Done. If vault_secrets is not 2, store project_url and service_role_key again (docs/infra-setup.md, section 1, step 5).');
}

await main();
