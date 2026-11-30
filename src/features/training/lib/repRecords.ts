import type { Workout, WorkoutSet } from '../../../db/index';
import { isWeightedSet, pairPartnerIndex } from './sets';

/**
 * Rep records: the heaviest weight lifted for at least N reps, per exercise.
 *
 * Rules (pure, derived; no data model):
 * - Only performed, weighted working sets (`isWeightedSet`): warm-ups and
 *   bodyweight sets never count; deleted workouts / tombstones are skipped.
 * - A set with more reps also counts for a lower target: 100 kg × 8 is a
 *   record for 1, 3, 5 and 8 reps.
 * - Tie: the first (oldest) date keeps the record; only a heavier weight replaces it.
 * - Unilateral: a left/right pair counts as one set with the **weaker side**
 *   (lowest weight, fewest reps of the two); a side without a logged partner
 *   does not count. Defensible: you only "own" a rep record you did on both sides.
 */

export const DEFAULT_REP_TARGETS = [1, 3, 5, 8, 10] as const;

export interface RepRecord {
  /** Target rep count (at least this many reps). */
  reps: number;
  weight: number;
  date: Date;
  workoutId: string;
}

/** Sets of one exercise as effective {weight, reps} pairs (unilateral pairs merged to the weaker side). */
export function effectiveSets(sets: WorkoutSet[]): Array<{ weight: number; reps: number }> {
  const out: Array<{ weight: number; reps: number }> = [];
  sets.forEach((s, i) => {
    if (!s.side) {
      if (isWeightedSet(s)) out.push({ weight: s.weight!, reps: s.actualReps! });
      return;
    }
    if (s.side !== 'left') return; // handle each pair once, from its left side
    const partner = pairPartnerIndex(sets, i);
    const r = partner >= 0 ? sets[partner]! : null;
    if (!r || !isWeightedSet(s) || !isWeightedSet(r)) return;
    out.push({
      weight: Math.min(s.weight!, r.weight!),
      reps: Math.min(s.actualReps!, r.actualReps!),
    });
  });
  return out;
}

function chronological(workouts: Workout[]): Workout[] {
  return workouts
    .filter(w => !w.deleted && w.status === 'completed')
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
}

/** Best weight per rep target for one exercise; targets without a record are left out. */
export function repRecords(
  workouts: Workout[],
  exerciseId: string,
  repTargets: readonly number[] = DEFAULT_REP_TARGETS,
): RepRecord[] {
  const best = new Map<number, RepRecord>();
  for (const w of chronological(workouts)) {
    for (const ex of w.exercises) {
      if (ex.exerciseId !== exerciseId) continue;
      for (const s of effectiveSets(ex.sets)) {
        for (const target of repTargets) {
          if (s.reps < target) continue;
          const cur = best.get(target);
          if (!cur || s.weight > cur.weight) {
            best.set(target, { reps: target, weight: s.weight, date: w.startedAt, workoutId: w.id });
          }
        }
      }
    }
  }
  return [...best.values()].sort((a, b) => a.reps - b.reps);
}

export interface NewRepRecord {
  exerciseId: string;
  reps: number;
  weight: number;
  /** Previous record weight for this rep target; null when that target had none yet. */
  previousWeight: number | null;
}

/**
 * Rep records set in `session` compared with the `previous` (earlier) workouts.
 * An exercise without any earlier weighted sets gives none (a first session is
 * a starting point, like the 1RM PR rule). Per exercise only the most telling
 * records are returned: a record for 8 reps at 100 kg hides the same-or-lower
 * targets at the same weight (so one set never yields four lines).
 */
export function newRepRecords(
  previous: Workout[],
  session: Workout,
  repTargets: readonly number[] = DEFAULT_REP_TARGETS,
): NewRepRecord[] {
  const out: NewRepRecord[] = [];
  const ids = [...new Set(session.exercises.map(e => e.exerciseId))];
  for (const exerciseId of ids) {
    const before = repRecords(previous, exerciseId, repTargets);
    if (before.length === 0) continue;
    const prevByReps = new Map(before.map(r => [r.reps, r.weight]));
    const alone: Workout = { ...session, exercises: session.exercises.filter(e => e.exerciseId === exerciseId) };
    const now = repRecords([alone], exerciseId, repTargets);
    const fresh = now
      .filter(r => r.weight > (prevByReps.get(r.reps) ?? 0))
      .map(r => ({ exerciseId, reps: r.reps, weight: r.weight, previousWeight: prevByReps.get(r.reps) ?? null }));
    out.push(
      ...fresh.filter(
        r => !fresh.some(o => o !== r && o.reps > r.reps && o.weight >= r.weight),
      ),
    );
  }
  return out;
}
