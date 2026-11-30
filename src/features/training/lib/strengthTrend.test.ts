import { describe, expect, it } from 'vitest';
import type { Workout, WorkoutSet } from '../../../db';
import {
  changeSinceStart,
  frequencyInsight,
  sinceStartText,
  weeklyStrengthIndex,
  weeklyTrainingCounts,
  type StrengthWeek,
} from './strengthTrend';

// Wednesday 11 Nov 2026 (ISO week 46, Monday 9 Nov).
const NOW = new Date(2026, 10, 11, 12, 0, 0);
const set = (weight: number, reps: number, extra: Partial<WorkoutSet> = {}): WorkoutSet =>
  ({ setNumber: 1, plannedReps: reps, weight, actualReps: reps, completed: true, ...extra }) as WorkoutSet;

/** A training `weeksAgo` weeks before the running week (Monday + 1 day), with one set per exercise. */
function w(weeksAgo: number, lifts: Record<string, WorkoutSet[]>, extra: Partial<Workout> = {}): Workout {
  return {
    id: `w${weeksAgo}-${Object.keys(lifts).join('')}-${Math.random()}`,
    startedAt: new Date(2026, 10, 10 - 7 * weeksAgo, 10),
    status: 'completed',
    exercises: Object.entries(lifts).map(([exerciseId, sets]) => ({ exerciseId, sets })),
    ...extra,
  } as unknown as Workout;
}

describe('weeklyTrainingCounts', () => {
  it('counts per ISO week, zero for an empty week, running week partial', () => {
    const rows = weeklyTrainingCounts([w(0, { a: [set(50, 5)] }), w(0, { a: [set(50, 5)] }), w(2, { a: [set(50, 5)] })], 4, NOW);
    expect(rows.map(r => r.trainings)).toEqual([0, 1, 0, 2]);
    expect(rows.map(r => r.partial)).toEqual([false, false, false, true]);
  });

  it('ignores deleted workouts and tombstones', () => {
    const rows = weeklyTrainingCounts([w(0, {}, { deleted: true } as Partial<Workout>)], 2, NOW);
    expect(rows.map(r => r.trainings)).toEqual([0, 0]);
  });
});

describe('weeklyStrengthIndex', () => {
  it('is empty without data', () => {
    const rows = weeklyStrengthIndex([], 'epley', 8, NOW);
    expect(rows).toHaveLength(8);
    expect(rows.every(r => r.index === null)).toBe(true);
  });

  it('single exercise: 100 at the start, follows the 1RM', () => {
    const ws = [7, 6, 5, 4].map((n, i) => w(n, { a: [set(100 + i * 10, 1)] }));
    const rows = weeklyStrengthIndex(ws, 'epley', 8, NOW, { exerciseId: 'a' });
    expect(rows[0]!.index).toBe(100);
    expect(rows[3]!.index).toBe(130);
  });

  it('a week without training keeps the index (window) with 0 trainings', () => {
    const ws = [w(5, { a: [set(100, 1)] }), w(4, { a: [set(100, 1)] }), w(2, { a: [set(120, 1)] })];
    const rows = weeklyStrengthIndex(ws, 'epley', 6, NOW, { exerciseId: 'a' });
    expect(rows[2]!.trainings).toBe(0); // 3 weeks ago
    expect(rows[2]!.index).toBe(100);
    expect(rows[4]!.index).toBeGreaterThan(100); // trained at 120 two weeks ago
  });

  it('needs 3 logged weeks per exercise', () => {
    const ws = [w(3, { a: [set(100, 1)] }), w(2, { a: [set(100, 1)] })];
    const rows = weeklyStrengthIndex(ws, 'epley', 6, NOW, { exerciseId: 'a' });
    expect(rows.every(r => r.index === null)).toBe(true);
  });

  it('an exercise that starts halfway gets its own baseline', () => {
    const ws = [
      w(7, { a: [set(100, 1)] }), w(6, { a: [set(100, 1)] }), w(5, { a: [set(100, 1)] }),
      w(4, { a: [set(100, 1)], b: [set(40, 1)] }), w(3, { a: [set(100, 1)], b: [set(40, 1)] }),
      w(2, { a: [set(100, 1)], b: [set(44, 1)] }), w(1, { a: [set(100, 1)], b: [set(48, 1)] }),
    ];
    const rows = weeklyStrengthIndex(ws, 'epley', 8, NOW);
    expect(rows[0]!.index).toBeNull(); // only one exercise, "all" needs 2
    expect(rows[4]!.index).toBe(100);
    expect(rows[6]!.exercises).toBe(2);
    expect(rows[6]!.index).toBeCloseTo(109.1, 1); // b baseline = best of its first 4 weeks (48): a 1.0, b 1.0 vs anchor 0.917
  });

  it('a deload week lowers the index', () => {
    const ws = [w(5, { a: [set(100, 1)] }), w(4, { a: [set(110, 1)] }), w(3, { a: [set(120, 1)] }), w(2, { a: [set(90, 1)] })];
    const rows = weeklyStrengthIndex(ws, 'epley', 6, NOW, { exerciseId: 'a' });
    expect(rows[3]!.index).toBeLessThan(rows[2]!.index!);
  });

  it('ignores warm-ups, unweighted sets, tombstones and excluded exercises', () => {
    const lifts = (weight: number) => ({ a: [set(weight, 1), set(500, 5, { warmup: true }), set(0, 10)], gone: [set(1000, 1)] });
    const ws = [w(5, lifts(100)), w(4, lifts(100)), w(3, lifts(100)), w(2, lifts(200), { deleted: true } as Partial<Workout>)];
    const rows = weeklyStrengthIndex(ws, 'epley', 6, NOW, { exerciseId: 'a' });
    expect(rows[2]!.index).toBe(100);
    expect(rows[3]!.index).toBe(100);
    const all = weeklyStrengthIndex(ws, 'epley', 6, NOW, { excludeExerciseIds: new Set(['gone']), minExercises: 1 });
    expect(all[3]!.exercises).toBe(1);
  });

  it('marks the running week partial', () => {
    const rows = weeklyStrengthIndex([], 'epley', 3, NOW);
    expect(rows.map(r => r.partial)).toEqual([false, false, true]);
  });
});

const week = (trainings: number, index: number | null, partial = false): StrengthWeek =>
  ({ key: 'k', start: new Date(), trainings, index, exercises: 2, partial });

describe('changeSinceStart', () => {
  it('compares the first indexed and last complete week', () => {
    expect(changeSinceStart([week(2, 100), week(2, 104), week(2, 108), week(1, 50, true)])).toBe(8);
    expect(changeSinceStart([week(2, 100)])).toBeNull();
  });
  it('formats', () => {
    expect(sinceStartText(8)).toBe('+8% sinds start');
    expect(sinceStartText(-3.5)).toBe('−3,5% sinds start');
  });
});

describe('frequencyInsight', () => {
  /** n weeks, 4-week blocks alternating 2x and 3x per week, +2 index per block at 3x and +0.5 at 2x. */
  function series(blocks: number[]): StrengthWeek[] {
    const out: StrengthWeek[] = [week(2, 100)];
    let idx = 100;
    for (const freq of blocks) {
      for (let i = 0; i < 4; i++) {
        if (i === 3) idx += freq === 3 ? 2 : 0.5;
        out.push(week(freq, idx));
      }
    }
    return out;
  }

  it('is too short under 12 weeks', () => {
    expect(frequencyInsight(series([2, 3])).status).toBe('too-short');
  });

  it('groups by frequency with at least 2 blocks each', () => {
    const r = frequencyInsight(series([2, 3, 2, 3, 3]));
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.groups.map(g => [g.frequency, g.blocks])).toEqual([[2, 2], [3, 3]]);
    expect(r.groups[1]!.averageChange).toBeGreaterThan(r.groups[0]!.averageChange);
  });

  it('says nothing when only one frequency has enough blocks', () => {
    expect(frequencyInsight(series([3, 3, 3, 2])).status).toBe('no-contrast');
    expect(frequencyInsight(series([3, 3, 3, 3])).status).toBe('no-contrast');
  });

  it('ignores the running week', () => {
    const s = series([2, 3, 2, 3]);
    s.push(week(7, 500, true));
    expect(frequencyInsight(s).status).toBe('ok');
  });
});
