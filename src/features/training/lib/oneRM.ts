/**
 * 1RM formulas (E4-02, E8-01). Pure (no Dexie/React) so the push service worker bundle
 * (`src/sw/pushSw.ts`, via `weekReview` → `metrics`) can use them; `hooks/useProgress`
 * re-exports them for existing imports.
 */

export type OneRMFormula = 'epley' | 'brzycki' | 'lombardi';

export function calculate1RM(weight: number, reps: number, formula: OneRMFormula): number {
  if (reps <= 0 || weight <= 0) return 0;
  if (reps === 1) return weight;

  switch (formula) {
    case 'epley':
      return weight * (1 + reps / 30);
    case 'brzycki':
      if (reps >= 37) {
        // Brzycki is undefined at >=37 reps; fall back to Epley for a stable estimate.
        return calculate1RM(weight, reps, 'epley');
      }
      return weight * (36 / (37 - reps));
    case 'lombardi':
      return weight * Math.pow(reps, 0.1);
  }
}

/**
 * Inverse of `calculate1RM`: estimates the weight liftable for `reps` reps,
 * given a known 1RM and formula. Used to suggest a schema start weight.
 */
export function estimateWeightForReps(oneRM: number, reps: number, formula: OneRMFormula): number {
  if (oneRM <= 0 || reps <= 0) return 0;
  if (reps === 1) return oneRM;

  switch (formula) {
    case 'epley':
      return oneRM / (1 + reps / 30);
    case 'brzycki':
      if (reps >= 37) {
        // Brzycki is undefined at >=37 reps; fall back to Epley.
        return estimateWeightForReps(oneRM, reps, 'epley');
      }
      return (oneRM * (37 - reps)) / 36;
    case 'lombardi':
      return oneRM / Math.pow(reps, 0.1);
  }
}

/**
 * Inverse of `calculate1RM` for the reps: how many reps a known 1RM predicts at
 * `weight` (not rounded). 1 when the weight is at or above the 1RM, 0 without data.
 */
export function estimateRepsForWeight(oneRM: number, weight: number, formula: OneRMFormula): number {
  if (oneRM <= 0 || weight <= 0) return 0;
  const ratio = oneRM / weight;
  if (ratio <= 1) return 1;
  switch (formula) {
    case 'epley':
      return 30 * (ratio - 1);
    case 'brzycki':
      return 37 - 36 / ratio;
    case 'lombardi':
      return Math.pow(ratio, 10);
  }
}
