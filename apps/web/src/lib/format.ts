import type { StringStatus } from '@gaia-translate/shared';
import type { OverviewRow } from './types.ts';

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '';
  const diff = (new Date(iso).getTime() - now) / 1000;
  const abs = Math.abs(diff);
  if (abs < 45) return 'just now';
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, 'second'],
    [3600, 'minute'],
    [86400, 'hour'],
    [86400 * 7, 'day'],
    [86400 * 30, 'week'],
    [86400 * 365, 'month'],
    [Infinity, 'year'],
  ];
  const sizes = [1, 60, 3600, 86400, 86400 * 7, 86400 * 30, 86400 * 365];
  for (const [i, [limit, unit]] of steps.entries()) {
    if (abs < limit) return rtf.format(Math.round(diff / sizes[i]!), unit);
  }
  return '';
}

export function pct(value: number, total: number): number {
  return total === 0 ? 0 : Math.round((value / total) * 100);
}

export function statusOf(row: OverviewRow | undefined): StringStatus {
  if (!row) return 'untranslated';
  if (row.m === 'locked') return 'locked';
  if (row.s) return 'selected';
  return row.n > 0 ? 'proposed' : 'untranslated';
}

export const STATUS_LABEL: Record<StringStatus, string> = {
  untranslated: 'Untranslated',
  proposed: 'Proposed',
  selected: 'Selected',
  locked: 'Locked',
};

export function downloadFile(name: string, content: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function slugify(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
