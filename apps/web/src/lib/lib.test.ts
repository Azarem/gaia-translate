import { describe, expect, it } from 'vitest';
import { ApiError, explain, isConflict } from './errors.ts';
import { pct, slugify, statusOf, timeAgo } from './format.ts';

describe('ApiError / explain', () => {
  it('splits the machine id from its detail', () => {
    const e = new ApiError('invalid_text:header-changed', 400);
    expect(e.code).toBe('invalid_text');
    expect(e.detail).toBe('header-changed');
  });

  it('gives friendly messages for known ids and the text rules', () => {
    expect(explain(new ApiError('forbidden'))).toMatch(/permission/);
    expect(explain(new ApiError('invalid_text:header-changed'))).toMatch(/window codes/);
    expect(explain(new ApiError('invalid_text:something-new'))).toBe('The translation is not valid.');
    expect(explain(new ApiError('totally_new_id'))).toBe('totally_new_id');
  });

  it('recognises network failures and unknown values', () => {
    expect(explain(new TypeError('Failed to fetch'))).toMatch(/Check your connection/);
    expect(explain('x')).toBe('Something went wrong.');
  });

  it('detects optimistic-lock conflicts', () => {
    expect(isConflict(new ApiError('version_conflict'))).toBe(true);
    expect(isConflict(new ApiError('forbidden'))).toBe(false);
  });
});

describe('format', () => {
  const now = Date.parse('2026-12-16T12:00:00Z');

  it('formats relative times', () => {
    expect(timeAgo(null)).toBe('');
    expect(timeAgo('2026-12-16T11:59:50Z', now)).toBe('just now');
    expect(timeAgo('2026-12-16T11:00:00Z', now)).toBe('1 hour ago');
    expect(timeAgo('2026-12-14T12:00:00Z', now)).toBe('2 days ago');
  });

  it('computes percentages without dividing by zero', () => {
    expect(pct(1, 3)).toBe(33);
    expect(pct(5, 0)).toBe(0);
  });

  it('derives the status of a string from its overview row', () => {
    expect(statusOf(undefined)).toBe('untranslated');
    expect(statusOf({ k: '1', n: 0, s: null, m: 'auto' } as never)).toBe('untranslated');
    expect(statusOf({ k: '1', n: 2, s: null, m: 'auto' } as never)).toBe('proposed');
    expect(statusOf({ k: '1', n: 2, s: 'v', m: 'auto' } as never)).toBe('selected');
    expect(statusOf({ k: '1', n: 2, s: 'v', m: 'locked' } as never)).toBe('locked');
  });

  it('slugifies', () => {
    expect(slugify('  Pt-BR (Brazil)! ')).toBe('pt-br-brazil');
  });
});

describe('createZip', () => {
  it('writes stored entries with UTF-8 names that unzip tools read back', async () => {
    const { crc32, createZip } = await import('./zip.ts');
    expect(crc32(new TextEncoder().encode('hello')).toString(16)).toBe('3610a686');
    const zip = createZip([
      { path: 'lang-xx/language.json', content: '{}\n' },
      { path: 'lang-xx/strings/lang_xx_town.patch.asm', content: 'string_05A5B2! `Héllo “there”`' },
    ]);
    const v = new DataView(zip.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    const end = zip.length - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50);
    expect(v.getUint16(end + 10, true)).toBe(2);
    // Walk the central directory and read each entry back from its local header.
    let at = v.getUint32(end + 16, true);
    const dec = new TextDecoder();
    const out: Record<string, string> = {};
    for (let i = 0; i < 2; i++) {
      const nameLen = v.getUint16(at + 28, true);
      const name = dec.decode(zip.subarray(at + 46, at + 46 + nameLen));
      const local = v.getUint32(at + 42, true);
      const size = v.getUint32(local + 18, true);
      const start = local + 30 + v.getUint16(local + 26, true);
      out[name] = dec.decode(zip.subarray(start, start + size));
      at += 46 + nameLen;
    }
    expect(out['lang-xx/strings/lang_xx_town.patch.asm']).toBe('string_05A5B2! `Héllo “there”`');
  });
});
