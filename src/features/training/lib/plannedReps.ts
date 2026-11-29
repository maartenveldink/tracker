import type { WorkoutSet } from '../../../db/index';
import { formatDecimal } from './liveTraining';

/** "8–12" for a rep range, "10" for fixed reps (en-dash as elsewhere). */
export function formatRepRange(reps: number, repsMax?: number | null): string {
  return repsMax != null && repsMax > reps ? `${reps}–${repsMax}` : String(reps);
}

/** Planned rep target of one set ("8–12"), or null without a plan. */
export function plannedSetTarget(set: WorkoutSet | undefined): string | null {
  if (!set || set.plannedReps == null) return null;
  return formatRepRange(set.plannedReps, set.plannedRepsMax);
}

/** Set-card label: "Doel 8–12"; null without a plan (free workout, ad-hoc exercise). */
export function setGoalText(set: WorkoutSet | undefined): string | null {
  const target = plannedSetTarget(set);
  return target ? `Doel ${target}` : null;
}

/**
 * Planned weight text ("60 kg", "22,5 kg"); null without a weight or for 0
 * (bodyweight work: "Doel 0 kg" would be misleading).
 */
export function formatPlannedWeight(weight: number | null | undefined): string | null {
  if (weight == null || !(weight > 0)) return null;
  return `${formatDecimal(weight)} kg`;
}

/** Set-card label under "Gewicht": "Doel 60 kg"; null without a (positive) planned weight. */
export function setGoalWeightText(set: WorkoutSet | undefined): string | null {
  const text = formatPlannedWeight(set?.plannedWeight);
  return text ? `Doel ${text}` : null;
}
