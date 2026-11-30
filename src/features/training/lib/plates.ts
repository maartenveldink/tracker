import { DEFAULT_BAR_WEIGHT } from './warmup';

export { DEFAULT_BAR_WEIGHT };

/** Default plate sizes in kg, per side, largest first. Each size is assumed to be available in pairs, without limit. */
export const DEFAULT_PLATES: readonly number[] = [25, 20, 15, 10, 5, 2.5, 1.25];

export interface PlatesResult {
  /** Plates for ONE side of the bar, largest first (kg). Empty = bare bar. */
  perSide: number[];
  /** Total weight (kg) that is actually loaded: bar + 2 × perSide. */
  achievable: number;
  /** True when `achievable` equals the target. */
  exact: boolean;
  /** True when the target is below the bar weight (bare bar is the nearest). */
  belowBar: boolean;
}

/** Work in hundredths of a kg so 1.25 + 2.5 stays exact. */
const UNIT = 100;

/** Upper bound so a typo (999999 kg) cannot allocate a huge table. */
const MAX_PER_SIDE_KG = 1000;

/**
 * Which plates go on each side of the bar for a total `targetWeight` (kg).
 *
 * Plates are unlimited in number (pairs). The per-side load is the fewest
 * plates that reach the closest achievable weight: an exact fill when possible
 * (so 15 is one 15, not 10 + 5), otherwise the nearest reachable total. On a
 * tie between two equally close totals the LIGHTER one wins (never silently
 * loads more than asked). Among equal plate counts the largest plates win.
 * Below the bar weight the answer is the bare bar.
 */
export function platesPerSide(
  targetWeight: number,
  barWeight: number,
  availablePlates: readonly number[],
): PlatesResult {
  const bar = Number.isFinite(barWeight) && barWeight > 0 ? barWeight : 0;
  const target = Number.isFinite(targetWeight) ? targetWeight : 0;
  const bare: PlatesResult = {
    perSide: [],
    achievable: bar,
    exact: Math.abs(target - bar) < 1e-9,
    belowBar: target < bar - 1e-9,
  };
  if (target <= bar) return bare;

  const sizes = [
    ...new Set(
      availablePlates
        .filter(p => Number.isFinite(p) && p > 0)
        .map(p => Math.round(p * UNIT)),
    ),
  ]
    .filter(u => u > 0)
    .sort((a, b) => b - a);
  if (sizes.length === 0) return { ...bare, exact: false };

  // Both sides together, in units: compared against 2 × a per-side sum so halves stay exact.
  const wantBoth = Math.round((Math.min(target, 2 * MAX_PER_SIDE_KG + bar) - bar) * UNIT);
  const limit = Math.ceil(wantBoth / 2) + (sizes[0] ?? 0);

  // count[s] = fewest plates summing to exactly s; last[s] = a plate used (largest first on ties).
  const INF = Number.MAX_SAFE_INTEGER;
  const count = new Array<number>(limit + 1).fill(INF);
  const last = new Array<number>(limit + 1).fill(0);
  count[0] = 0;
  for (let s = 1; s <= limit; s++) {
    for (const size of sizes) {
      if (size > s) continue;
      const prev = count[s - size] ?? INF;
      if (prev !== INF && prev + 1 < (count[s] ?? INF)) {
        count[s] = prev + 1;
        last[s] = size;
      }
    }
  }

  // Nearest reachable sum; ties go to the lighter one (scan from the low end, strict <).
  let best = 0;
  let bestDist = wantBoth;
  for (let s = 1; s <= limit; s++) {
    if ((count[s] ?? INF) === INF) continue;
    const dist = Math.abs(2 * s - wantBoth);
    if (dist < bestDist) {
      best = s;
      bestDist = dist;
    }
  }

  const perSide: number[] = [];
  for (let s = best; s > 0; ) {
    const size = last[s] ?? 0;
    if (size <= 0) break;
    perSide.push(size / UNIT);
    s -= size;
  }
  perSide.sort((a, b) => b - a);

  const achievable = Math.round((bar + 2 * (best / UNIT)) * UNIT) / UNIT;
  return {
    perSide,
    achievable,
    exact: Math.abs(achievable - target) < 1e-9,
    belowBar: false,
  };
}

export function formatKg(n: number): string {
  return n.toLocaleString('nl-NL', { maximumFractionDigits: 2 });
}

/** "20 + 10 + 2,5", or "geen schijven" for the bare bar. */
export function formatPlates(perSide: readonly number[]): string {
  return perSide.length === 0 ? 'geen schijven' : perSide.map(formatKg).join(' + ');
}

/** Cleans a stored plate list: positive finite numbers, unique, largest first; falls back to the defaults when nothing is left. */
export function normalizePlates(plates: unknown): number[] {
  const list = Array.isArray(plates) ? (plates as unknown[]) : [];
  const clean = [
    ...new Set(
      list
        .filter((p): p is number => typeof p === 'number' && Number.isFinite(p))
        .map(p => Math.round(p * UNIT) / UNIT)
        .filter(p => p > 0),
    ),
  ].sort((a, b) => b - a);
  return clean.length > 0 ? clean : [...DEFAULT_PLATES];
}
