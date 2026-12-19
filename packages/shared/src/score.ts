import type { SelectionPolicy, VariantLike } from './types.ts';

const Z = 1.96; // 95% confidence

/** Lower bound of the Wilson score interval for the share of positive votes (0..1). */
export function wilson(up: number, down: number): number {
  const n = up + down;
  if (n === 0) return 0;
  const p = up / n;
  const z2 = Z * Z;
  return (p + z2 / (2 * n) - Z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / (1 + z2 / n);
}

/** Displayed rating on a 0-10 scale with one decimal. */
export function rating10(up: number, down: number): number {
  return Math.round(wilson(up, down) * 100) / 10;
}

/** Level shown next to a user name. The mockup used floor(xp / 100); we keep that curve. */
export function levelOf(xp: number): { level: number; into: number; next: number } {
  const per = 100;
  const level = Math.floor(xp / per);
  return { level, into: xp - level * per, next: per };
}

/** Best-first ordering used by the UI and the auto-selection policy. */
export function compareBest(a: VariantLike, b: VariantLike): number {
  if (b.wilson !== a.wilson) return b.wilson - a.wilson;
  const netA = a.up - a.down;
  const netB = b.up - b.down;
  if (netB !== netA) return netB - netA;
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
}

/**
 * Auto-selection policy. Returns the id of the variant that should be selected, or null when
 * no variant qualifies. Mirrors the SQL function `public.pick_winner` (kept in sync by tests).
 */
export function pickWinner(variants: readonly VariantLike[], policy: SelectionPolicy): string | null {
  if (policy.mode !== 'auto') return null;
  const active = variants.filter((v) => v.status === 'active').sort(compareBest);
  const top = active[0];
  if (!top) return null;
  if (top.up - top.down < policy.minNet) return null;
  const runnerUp = active[1];
  if (runnerUp && top.wilson - runnerUp.wilson < policy.margin) return null;
  return top.id;
}
