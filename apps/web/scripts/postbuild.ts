/**
 * Post-build steps:
 *  1. GitHub Pages serves 404.html for unknown paths: reuse the SPA shell so deep links work.
 *  2. Performance budget: the JavaScript and CSS needed for the first paint (what index.html loads eagerly) must stay
 *     small. Route chunks (workspace, settings, ...) load on demand and are not part of it.
 */
import { copyFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const dist = path.resolve(import.meta.dirname, '../dist');
copyFileSync(path.join(dist, 'index.html'), path.join(dist, '404.html'));
console.log('postbuild: dist/404.html written');

/** Gzipped kilobytes. Raise deliberately (and say why in the commit) if a feature needs it. */
const BUDGET = { js: 240, css: 14 };

const html = readFileSync(path.join(dist, 'index.html'), 'utf8');
const assets = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]!);
const sizes = { js: 0, css: 0 };
for (const asset of assets) {
  const kb = gzipSync(readFileSync(path.join(dist, asset))).length / 1024;
  sizes[asset.endsWith('.css') ? 'css' : 'js'] += kb;
}
console.log(`postbuild: initial load ${sizes.js.toFixed(1)} kB JS (budget ${BUDGET.js}), ${sizes.css.toFixed(1)} kB CSS (budget ${BUDGET.css}), gzipped`);
if (sizes.js > BUDGET.js || sizes.css > BUDGET.css) {
  console.error('postbuild: performance budget exceeded');
  process.exit(1);
}
