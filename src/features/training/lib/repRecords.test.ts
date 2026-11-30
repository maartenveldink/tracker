import { describe, expect, it } from 'vitest';
import type { Workout, WorkoutSet } from '../../../db/index';
import { newRepRecords, repRecords } from './repRecords';

type S = [number | null, number] | { w: number | null; r: number; warmup?: true; side?: 'left' | 'right'; done?: boolean };

function set(s: S, i: number): WorkoutSet {
  const o = Array.isArray(s) ? { w: s[0], r: s[1] } : s;
  return {
    exerciseId: 'a', setNumber: i + 1, plannedReps: o.r, actualReps: o.r, weight: o.w,
    completed: (o as { done?: boolean }).done ?? true, skipped: false,
    ...((o as { warmup?: true }).warmup ? { warmup: true as const } : {}),
    ...((o as { side?: 'left' | 'right' }).side ? { side: (o as { side: 'left' | 'right' }).side } : {}),
  };
}

let seq = 0;
function wo(day: number, sets: S[], extra: Partial<Workout> = {}, exerciseId = 'a'): Workout {
  seq++;
  return {
    id: `w${seq}`, schemaId: null, schemaName: null, schemaDayId: null, schemaDayName: null,
    exercises: [{ exerciseId, order: 0, notes: '', sets: sets.map(set) }],
    status: 'completed', startedAt: new Date(2026, 10, day, 10), pausedAt: null, totalPausedMs: 0,
    completedAt: new Date(2026, 10, day, 11), notes: '', ...extra,
  } as Workout;
}

describe('repRecords', () => {
  it('counts a heavier set with more reps for lower targets', () => {
    const r = repRecords([wo(1, [[100, 8]])], 'a');
    expect(r.map(x => [x.reps, x.weight])).toEqual([[1, 100], [3, 100], [5, 100], [8, 100]]);
  });

  it('first date wins a tie, a heavier weight replaces it', () => {
    const w1 = wo(1, [[100, 5]]);
    const w2 = wo(2, [[100, 5]]);
    expect(repRecords([w2, w1], 'a', [5])[0]!.workoutId).toBe(w1.id);
    expect(repRecords([w1, wo(3, [[102.5, 5]])], 'a', [5])[0]!.weight).toBe(102.5);
  });

  it('ignores warm-ups, bodyweight, unfinished sets and deleted workouts', () => {
    const w = wo(1, [{ w: 140, r: 5, warmup: true }, [null, 12], [0, 12], { w: 120, r: 5, done: false }]);
    expect(repRecords([w, wo(2, [[90, 5]], { deleted: true } as Partial<Workout>)], 'a')).toEqual([]);
  });

  it('skips tombstones (empty exercises) and other exercises', () => {
    const tomb = wo(1, [], { deleted: true } as Partial<Workout>);
    expect(repRecords([tomb, wo(2, [[50, 5]], {}, 'b')], 'a')).toEqual([]);
  });

  it('unilateral pair counts with the weaker side; lone side does not count', () => {
    const w = wo(1, [
      { w: 20, r: 10, side: 'left' }, { w: 18, r: 8, side: 'right' },
      { w: 30, r: 5, side: 'left' },
    ]);
    const r = repRecords([w], 'a');
    expect(r.map(x => [x.reps, x.weight])).toEqual([[1, 18], [3, 18], [5, 18], [8, 18]]);
  });
});

describe('newRepRecords', () => {
  it('reports a new record and hides dominated targets', () => {
    const prev = [wo(1, [[100, 5]])];
    const res = newRepRecords(prev, wo(2, [[105, 5]]));
    expect(res).toEqual([{ exerciseId: 'a', reps: 5, weight: 105, previousWeight: 100 }]);
  });

  it('first session gives none, equal weight gives none', () => {
    expect(newRepRecords([], wo(1, [[100, 5]]))).toEqual([]);
    expect(newRepRecords([wo(1, [[100, 5]])], wo(2, [[100, 5]]))).toEqual([]);
  });

  it('a new rep target on an exercise with history counts', () => {
    const res = newRepRecords([wo(1, [[100, 5]])], wo(2, [[80, 10]]));
    expect(res).toEqual([{ exerciseId: 'a', reps: 10, weight: 80, previousWeight: null }]);
  });
});
