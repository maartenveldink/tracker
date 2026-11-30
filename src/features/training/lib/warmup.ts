import type { WorkoutSet } from '../../../db/index';
import { isWarmupSet } from './sets';

/**
 * Warm-up suggestion for a heavy (compound) exercise. Small, fixed default
 * (no settings): 50% × 8, 70% × 5, 85% × 3 of the working weight, rounded to
 * the exercise's weight step. Warm-up sets never count (see `sets.ts`).
 */
const WARMUP_STEPS = [
  { fraction: 0.5, reps: 8 },
  { fraction: 0.7, reps: 5 },
  { fraction: 0.85, reps: 3 },
] as const;

/** Default barbell weight (kg) for plate-loaded exercises; no warm-up lighter than the bar. */
export const DEFAULT_BAR_WEIGHT = 20;

export interface WarmupLine {
  weight: number;
  reps: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Warm-up sets for `workingWeight`, lightest first. Weights are rounded to
 * `step`, never below `barWeight` (those sets are dropped), never at or above
 * the working weight, and duplicates after rounding are dropped. Empty for
 * bodyweight (no weight) or a weight too light for any warm-up.
 */
export function warmupSets(workingWeight: number | null | undefined, step: number, barWeight = 0): WarmupLine[] {
  if (workingWeight == null || !Number.isFinite(workingWeight) || workingWeight <= 0) return [];
  const inc = step > 0 ? step : 1;
  const lines: WarmupLine[] = [];
  for (const { fraction, reps } of WARMUP_STEPS) {
    const weight = round2(Math.round((workingWeight * fraction) / inc) * inc);
    if (weight <= 0 || weight < barWeight || weight >= workingWeight) continue;
    if (lines.some(l => l.weight === weight)) continue;
    lines.push({ weight, reps });
  }
  return lines;
}

/** The weight the first working set will be done with: its own, else its plan, else `fallback`. */
export function workingWeightOf(sets: WorkoutSet[], fallback: number | null): number | null {
  const first = sets.find(s => !isWarmupSet(s));
  const w = first?.weight ?? first?.plannedWeight ?? fallback;
  return w != null && w > 0 ? w : null;
}

/**
 * "Opwarmen toevoegen" is offered before the work starts: bilateral exercise
 * (not unilateral, no superset: out of scope), no warm-up yet, no set logged
 * or skipped yet, at least one working set.
 */
export function canAddWarmup(sets: WorkoutSet[], inSuperset: boolean): boolean {
  if (inSuperset || sets.length === 0) return false;
  if (sets.some(s => s.side !== undefined || isWarmupSet(s))) return false;
  return sets.every(s => !s.completed && !s.skipped);
}

/**
 * Put warm-up sets in front of the working sets and renumber (`setNumber` =
 * position). Working sets without a weight take `workingWeight` (the weight the
 * warm-ups were derived from), so it isn't lost when the set card moves on.
 */
export function withWarmupSets(
  sets: WorkoutSet[],
  exerciseId: string,
  lines: WarmupLine[],
  workingWeight?: number,
): WorkoutSet[] {
  if (lines.length === 0) return sets;
  const work =
    workingWeight != null
      ? sets.map(s => (s.weight === null && !s.warmup ? { ...s, weight: workingWeight } : s))
      : sets;
  const warm: WorkoutSet[] = lines.map(l => ({
    exerciseId,
    setNumber: 0,
    plannedReps: l.reps,
    plannedWeight: l.weight,
    actualReps: null,
    weight: l.weight,
    completed: false,
    skipped: false,
    warmup: true,
  }));
  return [...warm, ...work].map((s, i) => ({ ...s, setNumber: i + 1 }));
}

/** Number of working (non-warm-up) sets before `idx`: the index into the previous session's sets. */
export function workingIndex(sets: Pick<WorkoutSet, 'warmup'>[], idx: number): number {
  let n = 0;
  for (let i = 0; i < idx && i < sets.length; i++) if (!isWarmupSet(sets[i]!)) n++;
  return n;
}

/** 1-based number of a warm-up set among the warm-ups. */
export function warmupNumber(sets: Pick<WorkoutSet, 'warmup'>[], idx: number): number {
  let n = 0;
  for (let i = 0; i <= idx && i < sets.length; i++) if (isWarmupSet(sets[i]!)) n++;
  return Math.max(1, n);
}

