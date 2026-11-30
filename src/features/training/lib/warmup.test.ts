import { describe, expect, it } from 'vitest';
import type { Workout, WorkoutExercise, WorkoutSet } from '../../../db/index';
import { finishedBetterThanLastTime, weightedLines } from './celebration';
import { lastPerformedByExercise } from './lastPerformed';
import { afterSetLogged, exerciseStatus } from './liveTraining';
import { allTimePRs, workoutVolume } from './metrics';
import { doneRows, openSetValues, setDots, setProgress } from './setRegistration';
import { isCompletedSet, isWeightedSet, setVolume } from './sets';
import { canAddWarmup, warmupSets, withWarmupSets, workingIndex } from './warmup';
import { summarizeWorkout } from './workoutSummary';

const set = (p: Partial<WorkoutSet>): WorkoutSet => ({
  exerciseId: 'sq',
  setNumber: 1,
  plannedReps: 5,
  actualReps: null,
  weight: null,
  completed: false,
  skipped: false,
  ...p,
});
const done = (weight: number, reps: number, warmup = false): WorkoutSet =>
  set({ weight, actualReps: reps, completed: true, ...(warmup ? { warmup: true } : {}) });

describe('warmupSets', () => {
  it('suggests 50/70/85% rounded to the step', () => {
    expect(warmupSets(100, 2.5)).toEqual([
      { weight: 50, reps: 8 },
      { weight: 70, reps: 5 },
      { weight: 85, reps: 3 },
    ]);
    expect(warmupSets(102.5, 2.5).map(l => l.weight)).toEqual([52.5, 72.5, 87.5]);
  });
  it('is empty for bodyweight or a missing weight', () => {
    expect(warmupSets(0, 2.5)).toEqual([]);
    expect(warmupSets(null, 2.5)).toEqual([]);
  });
  it('drops sets under the bar and keeps the rest', () => {
    expect(warmupSets(60, 2.5, 20).map(l => l.weight)).toEqual([30, 42.5, 50]);
    expect(warmupSets(40, 2.5, 20).map(l => l.weight)).toEqual([20, 27.5, 35].filter(w => w >= 20));
    expect(warmupSets(20, 2.5, 20)).toEqual([]);
  });
  it('never reaches the working weight and drops duplicates after rounding', () => {
    expect(warmupSets(5, 5)).toEqual([]);
    const lines = warmupSets(10, 5);
    expect(new Set(lines.map(l => l.weight)).size).toBe(lines.length);
    expect(lines.every(l => l.weight < 10)).toBe(true);
  });
});

describe('withWarmupSets / canAddWarmup', () => {
  const work = [set({ setNumber: 1 }), set({ setNumber: 2 })];
  it('puts warm-ups in front and renumbers by position', () => {
    const out = withWarmupSets(work, 'sq', warmupSets(100, 2.5));
    expect(out.map(s => s.setNumber)).toEqual([1, 2, 3, 4, 5]);
    expect(out.map(s => !!s.warmup)).toEqual([true, true, true, false, false]);
    expect(out[0]).toMatchObject({ weight: 50, plannedReps: 8, completed: false });
    expect(workingIndex(out, 3)).toBe(0);
    expect(workingIndex(out, 4)).toBe(1);
  });
  it('is only offered before work starts, once, for bilateral non-superset', () => {
    expect(canAddWarmup(work, false)).toBe(true);
    expect(canAddWarmup(work, true)).toBe(false);
    expect(canAddWarmup([done(100, 5), set({})], false)).toBe(false);
    expect(canAddWarmup([set({ side: 'left' }), set({ side: 'right' })], false)).toBe(false);
    expect(canAddWarmup(withWarmupSets(work, 'sq', warmupSets(100, 2.5)), false)).toBe(false);
  });
});

describe('warm-ups never count', () => {
  const w = done(50, 8, true);
  it('predicates', () => {
    expect(isCompletedSet(w)).toBe(false);
    expect(isWeightedSet(w)).toBe(false);
    expect(setVolume(w)).toBe(0);
    expect(weightedLines([w, done(100, 5)])).toEqual([{ weight: 100, reps: 5 }]);
  });

  const ex = (sets: WorkoutSet[], id = 'sq'): WorkoutExercise => ({ exerciseId: id, order: 0, sets, notes: '' });
  const workout = (day: number, sets: WorkoutSet[]): Workout =>
    ({
      id: `w${day}`, schemaId: null, schemaName: null, schemaDayId: null, schemaDayName: null,
      exercises: [ex(sets)], status: 'completed', startedAt: new Date(2026, 10, day, 10), pausedAt: null,
      totalPausedMs: 0, completedAt: new Date(2026, 10, day, 11), notes: '',
    }) as Workout;

  it('volume, PRs, last performed and summary stay the same with warm-ups', () => {
    const plain = workout(2, [done(100, 5)]);
    const warm = workout(2, [done(50, 8, true), done(70, 5, true), done(85, 3, true), done(100, 5)]);
    expect(workoutVolume(warm)).toBe(workoutVolume(plain));
    expect(allTimePRs([warm], 'epley')).toEqual(allTimePRs([plain], 'epley'));
    expect(lastPerformedByExercise([warm]).get('sq')).toMatchObject({ weight: 100, reps: 5 });
    // A warm-up-only session is not a performance at all.
    expect(lastPerformedByExercise([workout(3, [done(50, 8, true)])]).has('sq')).toBe(false);
    const s = summarizeWorkout(warm, [workout(1, [done(90, 5)])], 'epley');
    const p = summarizeWorkout(plain, [workout(1, [done(90, 5)])], 'epley');
    expect(s.totalSets).toBe(1);
    expect(s.totalSets).toBe(p.totalSets);
    expect(s.volume).toBe(p.volume);
    expect(s.exercises[0]!.completedSets).toBe(1);
  });

  it('"better than last time" ignores warm-ups', () => {
    const before = [done(50, 8, true), set({})];
    const after = [done(50, 8, true), done(80, 5)];
    // Last time 100 x 5: today's 80 x 5 is worse, warm-up lines can't lift the average.
    expect(finishedBetterThanLastTime(before, after, [{ weight: 100, reps: 5 }], 'epley')).toBe(false);
  });
});

describe('live flow with warm-ups', () => {
  const sets = withWarmupSets([set({ plannedWeight: 100, weight: 100 }), set({ plannedWeight: 100, weight: 100 })], 'sq', [
    { weight: 50, reps: 8 },
    { weight: 70, reps: 5 },
  ]);
  const prev = [{ weight: 95, reps: 5 }, { weight: 95, reps: 5 }];

  it('exercise with only warm-ups logged is skipped, not done', () => {
    const ws = sets.map(s => (s.warmup ? { ...s, completed: true, actualReps: 5 } : { ...s, skipped: true }));
    expect(exerciseStatus({ exerciseId: 'sq', order: 0, sets: ws, notes: '' })).toBe('skipped');
  });

  it('a warm-up starts no rest; a working set does', () => {
    const ex: WorkoutExercise = { exerciseId: 'sq', order: 0, sets, notes: '' };
    expect(afterSetLogged([ex], 0, 0).rest).toBe(false);
    expect(afterSetLogged([ex], 0, 2).rest).toBe(true);
  });

  it('dots: warm-ups numbered apart, working sets start at 1; overview counts only working sets', () => {
    const dots = setDots(sets, 0);
    expect(dots.map(d => [d.warmup, d.number])).toEqual([[true, 1], [true, 2], [false, 1], [false, 2]]);
    expect(dots[0]!.ariaLabel).toBe('Opwarmen 1');
    expect(dots[2]!.ariaLabel).toBe('Set 1');
    expect(setProgress(sets)).toEqual({ done: 0, total: 2 });
  });

  it('the first working set does not take over the warm-up weight, previous refs line up', () => {
    const logged = sets.map(s => (s.warmup ? { ...s, completed: true, actualReps: s.plannedReps } : s));
    expect(openSetValues(logged, 2, prev)).toEqual({ weight: 100, reps: 5 });
    // Without its own weight the first working set falls back to last time, not the warm-up.
    const bare = logged.map(s => (s.warmup ? s : { ...s, weight: null, plannedWeight: undefined }));
    expect(openSetValues(bare, 2, prev)).toEqual({ weight: 95, reps: 5 });
    // An open warm-up shows its own suggestion, not the previous warm-up's values.
    const first = sets.map((s, i) => (i === 0 ? { ...s, completed: true, actualReps: 8 } : s));
    expect(openSetValues(first, 1, prev)).toEqual({ weight: 70, reps: 5 });
  });

  it('Gedaan list: warm-up rows say they do not count, working sets compare with the same working set', () => {
    const logged = [
      { ...sets[0]!, completed: true, actualReps: 8 },
      { ...sets[1]!, completed: true, actualReps: 5 },
      { ...sets[2]!, completed: true, actualReps: 6 },
      sets[3]!,
    ];
    const rows = doneRows(logged, prev);
    expect(rows.map(r => r.label)).toEqual([
      'Opwarmen 1 · 50 kg × 8',
      'Opwarmen 2 · 70 kg × 5',
      'Set 1 · 100 kg × 6',
    ]);
    expect(rows[0]!.delta.text).toBe('telt niet mee');
    // 100 kg vs 95 kg last time (set 1), not vs the 2nd previous set by raw position.
    expect(rows[2]!.delta).toEqual({ kind: 'up', text: '↑ +5 kg' });
  });
});
