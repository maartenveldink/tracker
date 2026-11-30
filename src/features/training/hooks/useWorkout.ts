import { useLiveQuery } from 'dexie-react-hooks';
import { removeSetAt } from '../lib/sets';
import { findInsertIndex, insertExerciseAt } from '../lib/insertPosition';
import { appendSet } from '../lib/liveTraining';
import { canAddWarmup, withWarmupSets, type WarmupLine } from '../lib/warmup';
import { appendRound } from '../lib/supersetRegistration';
import { canLinkWithPrevious, setSupersetLink } from '../lib/superset';
import { db, newId, freshSyncMeta, touchSyncMeta, type Workout, type WorkoutExercise, type WorkoutSet } from '../../../db/index';

export function useWorkout(id: string | undefined) {
  return useLiveQuery(
    async () => {
      if (!id) return undefined;
      const w = await db.workouts.get(id);
      return w && !w.deleted ? w : undefined;
    },
    [id],
  );
}

export interface ActiveWorkoutState {
  isLoading: boolean;
  workout: Workout | undefined;
}

export function useActiveWorkout() {
  return useLiveQuery<ActiveWorkoutState>(
    async () => {
      const workout = await db.workouts
        .where('status').anyOf('active', 'paused')
        .filter(w => !w.deleted)
        .first();
      return { isLoading: false, workout };
    },
    [],
  );
}

/** Start a workout from a schema or ad-hoc (E3-01, E2-11). */
export async function startWorkout(
  schemaId: string | null,
  schemaName: string | null,
  exercises: WorkoutExercise[],
  schemaDayId: string | null = null,
  schemaDayName: string | null = null,
): Promise<string> {
  const id = newId();
  await db.workouts.add({
    id,
    schemaId,
    schemaName,
    exercises,
    schemaDayId,
    schemaDayName,
    status: 'active',
    startedAt: new Date(),
    pausedAt: null,
    totalPausedMs: 0,
    completedAt: null,
    notes: '',
    ...freshSyncMeta(),
  });
  return id;
}

/** Update a single set within a workout exercise (E3-02, E3-04). */
/** The sets of one exercise as stored before and after a write. */
export interface SetsChange {
  before: WorkoutSet[];
  after: WorkoutSet[];
}

export async function updateWorkoutSet(
  workoutId: string,
  exerciseIndex: number,
  setIndex: number,
  update: Partial<WorkoutSet>,
): Promise<SetsChange | null> {
  return db.transaction('rw', db.workouts, async () => {
    const workout = await db.workouts.get(workoutId);
    if (!workout) return null;

    const exercises = [...workout.exercises];
    const exercise = exercises[exerciseIndex];
    if (!exercise) return null;

    const sets = [...exercise.sets];
    const existing = sets[setIndex];
    if (!existing) return null;

    sets[setIndex] = { ...existing, ...update };
    exercises[exerciseIndex] = { ...exercise, sets };

    await db.workouts.update(workoutId, { exercises, ...touchSyncMeta() });
    return { before: exercise.sets, after: sets };
  });
}

/** Add an extra set to a workout exercise (E3-05). */
export async function addWorkoutSet(
  workoutId: string,
  exerciseIndex: number,
): Promise<void> {
  await db.transaction('rw', db.workouts, async () => {
    const workout = await db.workouts.get(workoutId);
    if (!workout) return;

    const exercises = [...workout.exercises];
    const exercise = exercises[exerciseIndex];
    if (!exercise) return;

    exercises[exerciseIndex] = {
      ...exercise,
      sets: appendSet(exercise.sets, exercise.exerciseId),
    };

    await db.workouts.update(workoutId, { exercises, ...touchSyncMeta() });
  });
}

/** "Opwarmen toevoegen": put warm-up sets in front of an exercise's sets in one write. */
export async function addWorkoutWarmup(
  workoutId: string,
  exerciseIndex: number,
  lines: WarmupLine[],
  workingWeight?: number,
): Promise<void> {
  await db.transaction('rw', db.workouts, async () => {
    const workout = await db.workouts.get(workoutId);
    const exercise = workout?.exercises[exerciseIndex];
    if (!workout || !exercise || !canAddWarmup(exercise.sets, false)) return;
    const exercises = [...workout.exercises];
    exercises[exerciseIndex] = {
      ...exercise,
      sets: withWarmupSets(exercise.sets, exercise.exerciseId, lines, workingWeight),
    };
    await db.workouts.update(workoutId, { exercises, ...touchSyncMeta() });
  });
}

/**
 * Superset plus dot (E2): add a round to a pair of members in one write, see
 * `appendRound` (fills both up to one round more, with their own last values).
 */
export async function addSupersetRound(
  workoutId: string,
  memberIndices: [number, number],
): Promise<void> {
  await db.transaction('rw', db.workouts, async () => {
    const workout = await db.workouts.get(workoutId);
    if (!workout) return;
    const exercises = [...workout.exercises];
    const [ia, ib] = memberIndices;
    const a = exercises[ia];
    const b = exercises[ib];
    if (!a || !b) return;
    const [setsA, setsB] = appendRound(a.sets, b.sets, [a.exerciseId, b.exerciseId]);
    exercises[ia] = { ...a, sets: setsA };
    exercises[ib] = { ...b, sets: setsB };
    await db.workouts.update(workoutId, { exercises, ...touchSyncMeta() });
  });
}

/**
 * Remove a set from a workout exercise, renumbering the remaining sets. For a
 * unilateral exercise both sides of the left/right pair are removed together.
 */
export async function removeWorkoutSet(
  workoutId: string,
  exerciseIndex: number,
  setIndex: number,
): Promise<SetsChange | null> {
  return db.transaction('rw', db.workouts, async () => {
    const workout = await db.workouts.get(workoutId);
    if (!workout) return null;

    const exercises = [...workout.exercises];
    const exercise = exercises[exerciseIndex];
    if (!exercise) return null;

    const sets = removeSetAt(exercise.sets, setIndex);

    exercises[exerciseIndex] = { ...exercise, sets };
    await db.workouts.update(workoutId, { exercises, ...touchSyncMeta() });
    return { before: exercise.sets, after: sets };
  });
}

/** Remove an entire exercise from the workout, reindexing the remaining order. */
export async function removeWorkoutExercise(
  workoutId: string,
  exerciseIndex: number,
): Promise<void> {
  await db.transaction('rw', db.workouts, async () => {
    const workout = await db.workouts.get(workoutId);
    if (!workout) return;

    const exercises = workout.exercises
      .filter((_, i) => i !== exerciseIndex)
      .map((ex, i) => ({ ...ex, order: i }));

    await db.workouts.update(workoutId, { exercises, ...touchSyncMeta() });
  });
}

/**
 * Add an ad-hoc exercise to the current workout, directly after the last
 * finished exercise (see `findInsertIndex`) and renumber `order`. Resolves to the
 * index the exercise was inserted at, or -1 when the workout doesn't exist, so
 * callers can shift any index-keyed UI state.
 */
export async function addWorkoutExercise(
  workoutId: string,
  exerciseId: string,
  sets: number = 3,
  reps: number = 10,
): Promise<number> {
  return db.transaction('rw', db.workouts, async () => {
    const workout = await db.workouts.get(workoutId);
    if (!workout) return -1;

    const insertAt = findInsertIndex(workout.exercises);

    const newExercise: WorkoutExercise = {
      exerciseId,
      order: insertAt,
      sets: Array.from({ length: sets }, (_, i) => ({
        exerciseId,
        setNumber: i + 1,
        plannedReps: reps,
        actualReps: null,
        weight: null,
        completed: false,
        skipped: false,
      })),
      notes: '',
    };

    await db.workouts.update(workoutId, {
      exercises: insertExerciseAt(workout.exercises, newExercise, insertAt),
      ...touchSyncMeta(),
    });
    return insertAt;
  });
}

/** Update exercise-level notes (E3-09). */
export async function updateExerciseNotes(
  workoutId: string,
  exerciseIndex: number,
  notes: string,
): Promise<void> {
  await db.transaction('rw', db.workouts, async () => {
    const workout = await db.workouts.get(workoutId);
    if (!workout) return;

    const exercises = [...workout.exercises];
    const exercise = exercises[exerciseIndex];
    if (!exercise) return;

    exercises[exerciseIndex] = { ...exercise, notes };
    await db.workouts.update(workoutId, { exercises, ...touchSyncMeta() });
  });
}

/** Update workout-level notes (E3-09). */
export async function updateWorkoutNotes(
  workoutId: string,
  notes: string,
): Promise<void> {
  await db.workouts.update(workoutId, { notes, ...touchSyncMeta() });
}

/** Update an entire workout's exercises and notes (E4-08). */
export async function updateWorkout(
  workoutId: string,
  exercises: WorkoutExercise[],
  notes: string,
): Promise<void> {
  await db.transaction('rw', db.workouts, async () => {
    await db.workouts.update(workoutId, { exercises, notes, ...touchSyncMeta() });
  });
}

/** Pause a workout (E3-07). */
export async function pauseWorkout(workoutId: string): Promise<void> {
  await db.workouts.update(workoutId, {
    status: 'paused',
    pausedAt: new Date(),
    ...touchSyncMeta(),
  });
}

/** Resume a paused workout (E3-07). */
export async function resumeWorkout(workoutId: string): Promise<void> {
  await db.transaction('rw', db.workouts, async () => {
    const workout = await db.workouts.get(workoutId);
    if (!workout || !workout.pausedAt) return;

    const pauseDuration = Date.now() - workout.pausedAt.getTime();
    await db.workouts.update(workoutId, {
      status: 'active',
      pausedAt: null,
      totalPausedMs: workout.totalPausedMs + pauseDuration,
      ...touchSyncMeta(),
    });
  });
}

/** Complete a workout (E3-06, E3-08). */
export async function completeWorkout(workoutId: string): Promise<void> {
  await db.transaction('rw', db.workouts, async () => {
    const workout = await db.workouts.get(workoutId);
    if (!workout) return;

    let totalPausedMs = workout.totalPausedMs;
    if (workout.pausedAt) {
      totalPausedMs += Date.now() - workout.pausedAt.getTime();
    }

    await db.workouts.update(workoutId, {
      status: 'completed',
      completedAt: new Date(),
      pausedAt: null,
      totalPausedMs,
      ...touchSyncMeta(),
    });
  });
}

/** Replace all sets of one workout exercise (skip / restore an exercise). */
export async function setExerciseSets(
  workoutId: string,
  exerciseIndex: number,
  sets: WorkoutSet[],
): Promise<void> {
  await db.transaction('rw', db.workouts, async () => {
    const workout = await db.workouts.get(workoutId);
    const exercise = workout?.exercises[exerciseIndex];
    if (!workout || !exercise) return;
    const exercises = [...workout.exercises];
    exercises[exerciseIndex] = { ...exercise, sets };
    await db.workouts.update(workoutId, { exercises, ...touchSyncMeta() });
  });
}

/**
 * Link a workout exercise as superset with the one above it, or unlink it
 * (`setSupersetLink`). Only `supersetGroup` changes; sets stay as they are.
 * Linking is refused unless `canLinkWithPrevious` (nothing logged or skipped in
 * the resulting group); unlinking is always allowed.
 */
export async function setExerciseSuperset(
  workoutId: string,
  exerciseIndex: number,
  linkedToPrevious: boolean,
): Promise<void> {
  await db.transaction('rw', db.workouts, async () => {
    const workout = await db.workouts.get(workoutId);
    if (!workout) return;
    if (linkedToPrevious && !canLinkWithPrevious(workout.exercises, exerciseIndex)) return;
    const exercises = setSupersetLink(workout.exercises, exerciseIndex, linkedToPrevious, newId());
    if (exercises === workout.exercises) return;
    await db.workouts.update(workoutId, { exercises, ...touchSyncMeta() });
  });
}
