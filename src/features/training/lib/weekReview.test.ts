import { describe, expect, it } from 'vitest';
import type { Exercise, Workout, WorkoutSet } from '../../../db';
import { weekBounds, weekReview, weekReviewSummary } from './weekReview';

// Wednesday 11 Nov 2026 (ISO week 46, Monday 9 Nov .. Sunday 15 Nov).
const NOW = new Date(2026, 10, 11, 12, 0, 0);
const set = (weight: number | null, reps: number, extra: Partial<WorkoutSet> = {}): WorkoutSet =>
  ({ setNumber: 1, plannedReps: reps, weight, actualReps: reps, completed: true, skipped: false, ...extra }) as WorkoutSet;

let n = 0;
function w(start: Date, lifts: Record<string, WorkoutSet[]>, extra: Partial<Workout> = {}): Workout {
  return {
    id: `w${n++}`,
    startedAt: start,
    status: 'completed',
    exercises: Object.entries(lifts).map(([exerciseId, sets], order) => ({ exerciseId, order, sets, notes: '' })),
    ...extra,
  } as unknown as Workout;
}
/** A training `weeksAgo` weeks before the running week, on Monday + `dayOffset`. */
const at = (weeksAgo: number, dayOffset = 1, hour = 10) => new Date(2026, 10, 9 - 7 * weeksAgo + dayOffset, hour);

const ex = (id: string, primary: string[], secondary: string[] = []): Exercise =>
  ({ id, name: id, primaryMuscles: primary, secondaryMuscles: secondary }) as unknown as Exercise;
const exercises = new Map([
  ['bench', ex('bench', ['chest'], ['triceps'])],
  ['squat', ex('squat', ['quadriceps'])],
]);
const review = (workouts: Workout[], now = NOW) => weekReview({ workouts, exercises, formula: 'epley', now });

describe('weekBounds', () => {
  it('is Monday 00:00 .. next Monday 00:00 of the week containing the date', () => {
    const b = weekBounds(NOW);
    expect(b.start).toEqual(new Date(2026, 10, 9));
    expect(b.end).toEqual(new Date(2026, 10, 16));
  });

  it('keeps 7 calendar days across the DST switch (last Sunday of October, NL)', () => {
    const b = weekBounds(new Date(2026, 9, 28, 12)); // week of Mon 26 Oct, clocks go back on Sun 25 Oct -> next week fine
    expect(b.start).toEqual(new Date(2026, 9, 26));
    expect(b.end).toEqual(new Date(2026, 10, 2));
    const spring = weekBounds(new Date(2026, 2, 25, 12)); // week of Mon 23 Mar, switch on Sun 29 Mar
    expect(spring.start).toEqual(new Date(2026, 2, 23));
    expect(spring.end).toEqual(new Date(2026, 2, 30));
  });
});

describe('weekReview: empty week', () => {
  it('has no blocks and the honest summary', () => {
    const r = review([w(at(1), { bench: [set(60, 5)] })]);
    expect(r.trainings).toBeNull();
    expect(r.volume).toBeNull();
    expect(r.records).toBeNull();
    expect(r.strength).toBeNull();
    expect(r.muscles).toBeNull();
    expect(weekReviewSummary(r)).toBe('Geen trainingen deze week');
  });

  it('ignores deleted workouts, tombstones and unfinished workouts', () => {
    const r = review([
      w(at(0), { bench: [set(60, 5)] }, { deleted: true } as Partial<Workout>),
      w(at(0), {}, { status: 'active' }),
    ]);
    expect(r.trainings).toBeNull();
  });
});

describe('weekReview: trainings and consistency', () => {
  it('counts the week, with streak and average from consistency', () => {
    const r = review([
      w(at(2), { bench: [set(60, 5)] }),
      w(at(1), { bench: [set(60, 5)] }),
      w(at(0, 0), { bench: [set(60, 5)] }),
      w(at(0, 2), { bench: [set(60, 5)] }, {}),
    ]);
    expect(r.trainings?.count).toBe(2);
    expect(r.trainings?.streakWeeks).toBe(3);
    expect(r.trainings?.avgPerWeek).toBeGreaterThan(0);
  });

  it('counts a workout on Sunday 23:59 in this week and Monday 00:00 in the next', () => {
    const sunday = w(new Date(2026, 10, 15, 23, 59), { bench: [set(60, 5)] });
    const monday = w(new Date(2026, 10, 16, 0, 0), { bench: [set(60, 5)] });
    expect(review([sunday, monday], new Date(2026, 10, 15, 23, 59)).trainings?.count).toBe(1);
    expect(review([sunday, monday], new Date(2026, 10, 16, 8)).trainings?.count).toBe(1);
  });

  it('reviews the week of `now`, also over the DST switch', () => {
    const now = new Date(2026, 9, 25, 20); // Sunday 25 Oct 2026, the 25-hour day
    const r = review([w(new Date(2026, 9, 19, 9), { bench: [set(60, 5)] }), w(new Date(2026, 9, 26, 9), { bench: [set(60, 5)] })], now);
    expect(r.trainings?.count).toBe(1);
    expect(r.weekStart).toEqual(new Date(2026, 9, 19));
  });
});

describe('weekReview: volume', () => {
  it('compares with last week; warm-ups do not count', () => {
    const r = review([
      w(at(1), { bench: [set(50, 10)] }), // 500
      w(at(0), { bench: [set(100, 5, { warmup: true }), set(60, 10)] }), // 600
    ]);
    expect(r.volume).toEqual({ kg: 600, previousKg: 500, deltaPct: 20 });
  });

  it('first week: no previous week, no delta', () => {
    const r = review([w(at(0), { bench: [set(60, 10)] })]);
    expect(r.volume).toEqual({ kg: 600, previousKg: 0, deltaPct: null });
  });

  it('a bodyweight-only week has no volume block', () => {
    const r = review([w(at(0), { bench: [set(null, 12)] })]);
    expect(r.trainings?.count).toBe(1);
    expect(r.volume).toBeNull();
  });
});

describe('weekReview: records', () => {
  const before = w(at(1), { bench: [set(60, 5)] });

  it('week without records has no records block', () => {
    const r = review([before, w(at(0), { bench: [set(55, 5)] })]);
    expect(r.records).toBeNull();
  });

  it('first ever session of an exercise is a starting point, not a record', () => {
    expect(review([w(at(0), { bench: [set(60, 5)] })]).records).toBeNull();
  });

  it('finds a 1RM PR and a rep record, counted once per exercise', () => {
    const r = review([before, w(at(0), { bench: [set(70, 5)] })]);
    expect(r.records?.prs.map(p => p.exerciseId)).toEqual(['bench']);
    expect(r.records?.prs[0]).toMatchObject({ weight: 70, reps: 5 });
    expect(r.records?.repRecords.length).toBeGreaterThan(0);
    expect(r.records?.exerciseCount).toBe(1);
  });

  it('warm-ups never make a record', () => {
    const r = review([before, w(at(0), { bench: [set(120, 5, { warmup: true }), set(55, 5)] })]);
    expect(r.records).toBeNull();
  });

  it('later weeks do not influence an earlier week', () => {
    const r = review([before, w(at(0), { bench: [set(55, 5)] }), w(at(-1), { bench: [set(90, 5)] })]);
    expect(r.records).toBeNull();
  });
});

describe('weekReview: muscles', () => {
  it('lists trained groups (secondary at half) and the untrained global groups', () => {
    const r = review([w(at(0), { bench: [set(60, 10)] })]);
    const trained = Object.fromEntries(r.muscles!.trained.map(m => [m.id, m.volume]));
    expect(trained).toEqual({ chest: 600, triceps: 300 });
    expect(r.muscles!.untrained.map(m => m.id)).toContain('quadriceps');
    expect(r.muscles!.untrained.map(m => m.id)).not.toContain('chest');
  });
});

describe('weekReview: running week and detailed muscles', () => {
  it('compares the running week with the same point of last week', () => {
    // NOW = Wednesday noon. Last week: Tue 400 kg (comparable) and Fri 1000 kg (not yet reached).
    const r = review([
      w(at(1, 1), { bench: [set(40, 10)] }),
      w(at(1, 4), { bench: [set(100, 10)] }),
      w(at(0, 1), { bench: [set(40, 10)] }),
    ]);
    expect(r.volume).toEqual({ kg: 400, previousKg: 400, deltaPct: 0 });
    expect(weekReviewSummary(r)).toBe('Jouw week: 1 training · volume +0%');
  });

  it('does not list a trained area as untrained when exercises store detailed muscles', () => {
    const detailed = new Map([['row', ex('row', ['lats'])]]);
    const r = weekReview({ workouts: [w(at(0), { row: [set(50, 10)] })], exercises: detailed, formula: 'epley', now: NOW });
    expect(r.muscles!.untrained.map(m => m.id)).not.toContain('back');
    expect(r.muscles!.untrained.map(m => m.id)).toContain('chest');
  });
});

describe('weekReview: strength', () => {
  it('is null without enough history', () => {
    expect(review([w(at(0), { bench: [set(60, 5)] })]).strength).toBeNull();
  });

  it('reports the change of the index over the week when there is history', () => {
    const ws: Workout[] = [];
    for (let i = 8; i >= 0; i--) {
      ws.push(w(at(i), { bench: [set(60 + (8 - i) * 2.5, 5)], squat: [set(80 + (8 - i) * 5, 5)] }));
    }
    const r = review(ws);
    expect(r.strength).not.toBeNull();
    expect(r.strength!.changePct).toBeGreaterThan(0);
  });
});

describe('weekReviewSummary', () => {
  it('has only counts and omits empty parts', () => {
    const ws = [w(at(1), { bench: [set(50, 10)] }), w(at(0), { bench: [set(60, 10)] }), w(at(0, 3), { bench: [set(70, 10)] })];
    const s = weekReviewSummary(review(ws));
    expect(s).toMatch(/^Jouw week: 2 trainingen · volume \+\d+%/);
    expect(s).not.toMatch(/bench|kg/i);
  });

  it('first week: no volume delta, singular training', () => {
    expect(weekReviewSummary(review([w(at(0), { bench: [set(60, 10)] })]))).toBe('Jouw week: 1 training');
  });
});
