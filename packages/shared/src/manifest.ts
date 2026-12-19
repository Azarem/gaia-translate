/**
 * Helpers for `modules/manifest.json` of the game repositories (the file the generator sites read).
 * Publishing a language adds an option to a "Language" group so the existing module selector shows it.
 */

export interface ManifestOption {
  name: string;
  module: string | null;
  default?: boolean;
  description?: string;
  image?: string;
}

export interface ManifestGroup {
  name: string;
  options: ManifestOption[];
}

export interface ManifestCategory {
  name: string;
  groups: ManifestGroup[];
}

export interface ModuleManifest {
  name: string;
  notes?: string[];
  modules: ManifestCategory[];
  [extra: string]: unknown;
}

export const LANGUAGE_CATEGORY = '🌐 Language';
export const LANGUAGE_GROUP = 'Text language';

/** Insert or update the option of a language module. Returns a new manifest object. */
export function upsertLanguageOption(manifest: ModuleManifest, option: { name: string; module: string; description?: string }): ModuleManifest {
  const next: ModuleManifest = JSON.parse(JSON.stringify(manifest));
  let category = next.modules.find((c) => c.name === LANGUAGE_CATEGORY);
  if (!category) {
    category = { name: LANGUAGE_CATEGORY, groups: [] };
    next.modules.unshift(category);
  }
  let group = category.groups.find((g) => g.name === LANGUAGE_GROUP);
  if (!group) {
    group = { name: LANGUAGE_GROUP, options: [{ name: 'English', module: null, default: true }] };
    category.groups.push(group);
  }
  const entry: ManifestOption = { name: option.name, module: option.module };
  if (option.description) entry.description = option.description;
  const existing = group.options.findIndex((o) => o.module === option.module);
  if (existing === -1) group.options.push(entry);
  else group.options[existing] = entry;
  return next;
}

/** All module names listed in a manifest, in manifest order (without duplicates). */
export function manifestModules(manifest: ModuleManifest): string[] {
  const out: string[] = [];
  for (const category of manifest.modules) {
    for (const group of category.groups ?? []) {
      for (const option of group.options ?? []) {
        if (option.module && !out.includes(option.module)) out.push(option.module);
      }
    }
  }
  return out;
}

const j = (v: unknown) => JSON.stringify(v);

/**
 * Serialises a manifest in the compact hand-written layout of `modules/manifest.json` (four-space indent, one line per
 * option), so a publish only touches the lines of the language option instead of reformatting the whole file.
 */
export function formatManifest(manifest: ModuleManifest): string {
  const inline = (o: Record<string, unknown>) => `{ ${Object.entries(o).map(([k, v]) => `${j(k)}: ${j(v)}`).join(', ')} }`;
  const lines: string[] = ['{'];
  const keys = Object.keys(manifest);
  keys.forEach((key, i) => {
    const comma = i < keys.length - 1 ? ',' : '';
    if (key !== 'modules') {
      lines.push(`    ${j(key)}: ${JSON.stringify(manifest[key], null, 4).replace(/\n/g, '\n    ')}${comma}`);
      return;
    }
    lines.push('    "modules": [');
    manifest.modules.forEach((c, ci) => {
      lines.push(`        { "name": ${j(c.name)}, "groups": [`);
      c.groups.forEach((g, gi) => {
        lines.push(`            { "name": ${j(g.name)}, "options": [`);
        g.options.forEach((o, oi) => lines.push(`                ${inline({ ...o })}${oi < g.options.length - 1 ? ',' : ''}`));
        lines.push(`            ] }${gi < c.groups.length - 1 ? ',' : ''}`);
      });
      lines.push(`        ] }${ci < manifest.modules.length - 1 ? ',' : ''}`);
    });
    lines.push(`    ]${comma}`);
  });
  lines.push('}', '');
  return lines.join('\n');
}
