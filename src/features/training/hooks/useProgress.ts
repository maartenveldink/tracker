import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Workout } from '../../../db/index';
import { workoutTombstone } from '../../../db/workoutTombstone';
import { isCompletedSet, isWeightedSet } from '../lib/sets';

// --- 1RM formulas (E4-02, E8-01) ---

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

// --- Types ---

export interface SessionSet {
  setNumber: number;
  reps: number;
  weight: number;
  estimated1RM: number;
  volume: number;
}

export interface ExerciseSession {
  workoutId: string;
  date: Date;
  schemaName: string | null;
  sets: SessionSet[];
  bestSet: SessionSet;
  best1RM: number;
}

export type PeriodFilter = '4w' | '3m' | 'all';

// --- Hook ---

/** Raw live query: `undefined` while loading (lets screens tell "loading" from "no workouts"). */
export function useCompletedWorkoutsQuery() {
  return useLiveQuery(
    async () => {
      const done = await db.workouts.where('status').equals('completed').sortBy('startedAt');
      return done.filter(w => !w.deleted);
    },
  );
}

export function useCompletedWorkouts() {
  return useCompletedWorkoutsQuery() ?? [];
}

/** Pure: builds the session history for one exercise from a list of workouts. */
export function computeExerciseSessions(
  workouts: Workout[],
  exerciseId: string | undefined,
  formula: OneRMFormula = 'epley',
): ExerciseSession[] {
  if (!exerciseId || !workouts.length) return [];

  return workouts
    .filter(w => w.exercises.some(e => e.exerciseId === exerciseId))
    .map(w => workoutToSession(w, exerciseId, formula))
    .filter((s): s is ExerciseSession => s !== null)
    .sort((a, b) => a.date.getTime() - b.date.getTime());
}

export function useProgress(
  exerciseId: string | undefined,
  formula: OneRMFormula = 'epley',
) {
  const workouts = useCompletedWorkouts();

  const sessions = useMemo<ExerciseSession[]>(
    () => computeExerciseSessions(workouts, exerciseId, formula),
    [workouts, exerciseId, formula],
  );

  return sessions;
}

function workoutToSession(
  workout: Workout,
  exerciseId: string,
  formula: OneRMFormula,
): ExerciseSession | null {
  const workoutExercise = workout.exercises.find(e => e.exerciseId === exerciseId);
  if (!workoutExercise) return null;

  // 1RM/history charts need external weight; bodyweight sets are skipped here.
  const completedSets = workoutExercise.sets.filter(isWeightedSet);
  if (completedSets.length === 0) return null;

  const sessionSets: SessionSet[] = completedSets.map(s => {
    const reps = s.actualReps!;
    const weight = s.weight!;
    return {
      setNumber: s.setNumber,
      reps,
      weight,
      estimated1RM: calculate1RM(weight, reps, formula),
      volume: weight * reps,
    };
  });

  const bestSet = sessionSets.reduce((best, current) =>
    current.estimated1RM > best.estimated1RM ? current : best,
  );

  return {
    workoutId: workout.id,
    date: workout.startedAt,
    schemaName: workout.schemaName,
    sets: sessionSets,
    bestSet,
    best1RM: bestSet.estimated1RM,
  };
}

// --- Exercises sorted by last session date ---

export interface ExerciseWithLastSession {
  id: string;
  lastSessionAt: Date;
}

export function useExercisesWithLastSession(): ExerciseWithLastSession[] {
  const workouts = useCompletedWorkouts();

  return useMemo(() => {
    // Build a map: exerciseId → most recent startedAt
    const lastSeen = new Map<string, Date>();

    for (const workout of workouts) {
      for (const ex of workout.exercises) {
        const hasCompletedSet = ex.sets.some(isCompletedSet);
        if (!hasCompletedSet) continue;

        const prev = lastSeen.get(ex.exerciseId);
        if (!prev || workout.startedAt > prev) {
          lastSeen.set(ex.exerciseId, workout.startedAt);
        }
      }
    }

    return Array.from(lastSeen.entries())
      .map(([id, lastSessionAt]): ExerciseWithLastSession => ({ id, lastSessionAt }))
      .sort((a, b) => b.lastSessionAt.getTime() - a.lastSessionAt.getTime());
  }, [workouts]);
}

/**
 * Maps each exercise id to its most recently registered 1RM (best set of the
 * latest completed session containing that exercise). Reactive.
 */
export function useLatestOneRMByExercise(formula: OneRMFormula = 'epley'): Map<string, number> {
  const workouts = useCompletedWorkouts();

  return useMemo(() => {
    const latestDate = new Map<string, Date>();
    const latest1RM = new Map<string, number>();

    for (const w of workouts) {
      for (const ex of w.exercises) {
        const completed = ex.sets.filter(isWeightedSet);
        if (completed.length === 0) continue;

        const best = Math.max(
          ...completed.map(s => calculate1RM(s.weight!, s.actualReps!, formula)),
        );
        const prev = latestDate.get(ex.exerciseId);
        if (!prev || w.startedAt > prev) {
          latestDate.set(ex.exerciseId, w.startedAt);
          latest1RM.set(ex.exerciseId, best);
        }
      }
    }

    return latest1RM;
  }, [workouts, formula]);
}

/**
 * Delete an entire workout (E4-06) without leaving its content behind. With a
 * backend (`VITE_PB_URL`) the row becomes a minimal, content-free tombstone so the
 * deletion still syncs; without one there is nothing to sync, so it is removed.
 */
export async function deleteWorkout(id: string): Promise<void> {
  // Lazy: `pb` touches `window` on load, and this module is imported by Node unit tests.
  const { backendConfigured } = await import('@/lib/pb');
  if (!backendConfigured()) {
    await db.workouts.delete(id);
    return;
  }
  // Best effort, before the tombstone: its share links go right away (the
  // server also cascades once the tombstone syncs). Never throws.
  try {
    const { deleteShareLinksForWorkout } = await import('@/lib/shareLink');
    await deleteShareLinksForWorkout(id);
  } catch {
    // e.g. the chunk could not load offline: the server cascade still cleans up.
  }
  await db.transaction('rw', db.workouts, async () => {
    if (await db.workouts.get(id)) await db.workouts.put(workoutTombstone({ id }));
  });
}

/** Filter sessions by period. */
export function filterByPeriod(sessions: ExerciseSession[], period: PeriodFilter): ExerciseSession[] {
  if (period === 'all') return sessions;

  const now = new Date();
  const cutoff = new Date(now);
  if (period === '4w') {
    cutoff.setDate(cutoff.getDate() - 28);
  } else {
    cutoff.setMonth(cutoff.getMonth() - 3);
  }

  return sessions.filter(s => s.date >= cutoff);
}
