import type { WorkoutSet } from '../../../db/index';

/**
 * Shared set predicates. A completed set with reps > 0 counts as a performed
 * set even without external weight (pull-ups, push-ups, planks: weight null/0).
 * Weight-based maths (volume, 1RM, PRs) only applies to weighted sets.
 */

/** A warm-up set: logged like any set, but it never counts towards sets, volume, 1RM or PRs. */
export function isWarmupSet(s: Pick<WorkoutSet, 'warmup'>): boolean {
  return s.warmup === true;
}

/**
 * A working set that was actually performed: completed with reps > 0.
 * Bodyweight sets count; warm-up sets never do (central exclusion: every
 * counter, 1RM, PR, comparison and "last performed" goes through here).
 */
export function isCompletedSet(s: WorkoutSet): boolean {
  return s.completed && !isWarmupSet(s) && s.actualReps !== null && s.actualReps > 0;
}

/** A performed set that also carries external weight (> 0): eligible for 1RM / PRs. */
export function isWeightedSet(s: WorkoutSet): boolean {
  return isCompletedSet(s) && s.weight !== null && s.weight > 0;
}

/** Volume in kg of one set (weight × reps); 0 for sets that aren't performed or have no weight. */
export function setVolume(s: WorkoutSet): number {
  return isWeightedSet(s) ? s.weight! * s.actualReps! : 0;
}

/**
 * Removes the set at `index` and renumbers the rest. Unilateral exercises log
 * each set as an adjacent left+right pair, so removing one side removes its
 * partner too; bilateral sets (no `side`) are removed alone.
 */
export function removeSetAt(sets: WorkoutSet[], index: number): WorkoutSet[] {
  if (!sets[index]) return sets;
  const drop = new Set<number>([index]);
  const partner = pairPartnerIndex(sets, index);
  if (partner >= 0) drop.add(partner);
  return sets
    .filter((_, i) => !drop.has(i))
    .map((set, i) => ({ ...set, setNumber: i + 1 }));
}

/**
 * The other side of a unilateral left/right pair (left at i ↔ right at i + 1),
 * or -1 for a bilateral set or a side without a partner.
 */
export function pairPartnerIndex(sets: { side?: 'left' | 'right' }[], index: number): number {
  const side = sets[index]?.side;
  if (side === 'left' && sets[index + 1]?.side === 'right') return index + 1;
  if (side === 'right' && sets[index - 1]?.side === 'left') return index - 1;
  return -1;
}
