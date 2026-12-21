import { emitBundle, type BundleResult } from '@gaia-translate/shared';
import { api } from './api.ts';
import type { Catalog } from './catalog.ts';
import type { Language } from './types.ts';
import { createZip } from './zip.ts';

/**
 * The files publishing would write for a language's current selection: language.json, strings/*.patch.asm and, when
 * the game has templates, templates.patch.asm. Paths start with the module folder (`lang-<code>/...`).
 */
export async function buildLanguageBundle(language: Language, game: string, catalog: Catalog): Promise<BundleResult> {
  const data = await api.exportLanguage(language.id);
  const spec = catalog.index.settings.templates;
  return emitBundle(
    { code: language.code, name: language.name, nativeName: language.native_name ?? undefined, game },
    catalog.strings,
    data.strings.map((s) => ({ key: s.key, text: s.text, author: s.credit ?? undefined })),
    spec && language.templates_effective?.length ? { spec, texts: language.templates_effective } : undefined,
  );
}

/** A language pack: the bundle as a .zip the robotrek.ing generator takes in its folder selection. */
export function languagePackZip(bundle: BundleResult): Blob {
  return new Blob([createZip(bundle.files.map((f) => ({ path: f.path, content: f.content })))], { type: 'application/zip' });
}

export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
