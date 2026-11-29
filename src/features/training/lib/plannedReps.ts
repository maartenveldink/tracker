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
 * Header text of an exercise: "3 × 8–12 · 60 kg". Based on the sets that carry
 * a plan (a unilateral left/right pair counts once). Sets added with the plus
 * dot copy the plan of the last set, so they count too: it shows what is
 * expected from the list as it is now. With differing ranges the first planned
 * set decides (the card shows the range of the opened set). Null without a plan.
 */
export function plannedSummary(sets: WorkoutSet[]): string | null {
  const planned = sets.filter(s => s.plannedReps != null);
  const first = planned[0];
  if (!first) return null;
  const count = planned.filter(s => s.side !== 'right').length;
  const text = `${count} × ${plannedSetTarget(first)}`;
  return first.plannedWeight != null ? `${text} · ${formatDecimal(first.plannedWeight)} kg` : text;
}
