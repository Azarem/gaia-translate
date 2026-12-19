/**
 * Copies every game's generated catalog (games/<game>/generated) into apps/web/public/catalog/<game>.
 * The generated files are committed, so this runs in CI without access to the source repositories.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const target = path.join(root, 'apps/web/public/catalog');
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });

for (const game of readdirSync(path.join(root, 'games'))) {
  const generated = path.join(root, 'games', game, 'generated');
  if (!existsSync(generated)) continue;
  cpSync(generated, path.join(target, game), { recursive: true });
  console.log(`catalog: ${game} -> apps/web/public/catalog/${game}`);
}
