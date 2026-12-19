/**
 * Copies packages/shared/src into supabase/functions/_shared/lib/shared so Edge Functions (Deno) can import it
 * with plain relative `.ts` paths. The copy is git-ignored and regenerated before `functions serve` and deploys.
 *
 *   node scripts/sync-shared.ts
 */
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const from = path.join(root, 'packages/shared/src');
const to = path.join(root, 'supabase/functions/_shared/lib/shared');

rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
cpSync(from, to, { recursive: true, filter: (src) => !/\.test\.ts$/.test(src) });
console.log(`Synced ${path.relative(root, from)} -> ${path.relative(root, to)}`);
