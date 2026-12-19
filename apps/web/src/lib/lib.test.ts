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
