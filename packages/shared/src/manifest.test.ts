import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatManifest, manifestModules, upsertLanguageOption, type ModuleManifest } from './manifest.ts';

const sample: ModuleManifest = {
  name: '0.1',
  notes: ['Early preview', 'Added: Debug Menu (optional)'],
  modules: [
    {
      name: '🛠 Debug',
      groups: [{ name: 'Debug Menu', options: [{ name: 'Disable', module: null, default: true }, { name: 'Enable', module: 'debug-menu', description: 'Replaces "Start".' }] }],
    },
  ],
};

describe('manifest', () => {
  it('formats in the hand-written layout and round-trips', () => {
    const text = formatManifest(sample);
    expect(text).toContain('{ "name": "Disable", "module": null, "default": true },');
    expect(JSON.parse(text)).toEqual(sample);
  });

  it('reproduces the current RobotrekRetranslated manifest byte for byte', () => {
    const file = path.resolve(import.meta.dirname, '../../../../RobotrekRetranslated/modules/manifest.json');
    let raw: string;
    try {
      raw = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    } catch {
      return; // sibling repository not checked out (CI)
    }
    expect(formatManifest(JSON.parse(raw))).toBe(raw.endsWith('\n') ? raw : `${raw}\n`);
  });

  it('adds one language option, idempotently, without touching other modules', () => {
    const once = upsertLanguageOption(sample, { name: 'Español', module: 'lang-es' });
    const twice = upsertLanguageOption(once, { name: 'Español (LatAm)', module: 'lang-es' });
    expect(manifestModules(twice)).toEqual(['lang-es', 'debug-menu']);
    const group = twice.modules[0]!.groups[0]!;
    expect(group.options.map((o) => o.name)).toEqual(['English', 'Español (LatAm)']);
    expect(twice.modules[1]).toEqual(sample.modules[0]);
  });
});
