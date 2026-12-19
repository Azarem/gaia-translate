/**
 * Writes the local Supabase URL and anon key into the root `.env` (read by the web app through Vite's `envDir`).
 *
 *   node scripts/setup-local-env.ts             # always refresh from `supabase status`
 *   node scripts/setup-local-env.ts --if-missing   # only when the file has no VITE_SUPABASE_URL (used by `npm run dev`)
 *
 * Needs `npm run db:start` to be running. Other lines of `.env` are kept.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const file = path.resolve(import.meta.dirname, '../.env');
const ifMissing = process.argv.includes('--if-missing');

const current = existsSync(file) ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : '';
const has = (key: string) => new RegExp(`^${key}=\\S+`, 'm').test(current);

if (ifMissing && has('VITE_SUPABASE_URL') && has('VITE_SUPABASE_ANON_KEY')) process.exit(0);

let status: Record<string, string> = {};
try {
  const out = execFileSync('npx', ['supabase', 'status', '-o', 'env'], { encoding: 'utf8', shell: true, stdio: ['ignore', 'pipe', 'ignore'] });
  for (const line of out.split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)="?(.*?)"?$/.exec(line.trim());
    if (m) status[m[1]!] = m[2]!;
  }
} catch {
  status = {};
}

const url = status.API_URL;
const anon = status.ANON_KEY ?? status.PUBLISHABLE_KEY;
if (!url || !anon) {
  console.warn('setup-local-env: local Supabase is not running. Start it with `npm run db:start`, then run `npm run env:local`.');
  process.exit(ifMissing ? 0 : 1);
}

const set = (text: string, key: string, value: string) => {
  const line = `${key}=${value}`;
  return new RegExp(`^${key}=.*$`, 'm').test(text) ? text.replace(new RegExp(`^${key}=.*$`, 'm'), line) : `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`;
};

let next = set(current, 'VITE_SUPABASE_URL', url);
next = set(next, 'VITE_SUPABASE_ANON_KEY', anon);
writeFileSync(file, next);
console.log(`setup-local-env: wrote VITE_SUPABASE_URL=${url} to .env`);
