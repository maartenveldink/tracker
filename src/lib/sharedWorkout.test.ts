import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Workout, WorkoutExercise, WorkoutSet } from '../db/index';
import { summarizeWorkout, type ExerciseResult, type WorkoutSummaryData } from '../features/training/lib/workoutSummary';
import type { SessionComparison } from '../features/training/lib/celebration';
import { calculate1RM } from '../features/training/hooks/useProgress';
import {
  buildSharedWorkoutPayload,
  cleanText,
  payloadBytes,
  isSharedWorkoutPayload,
  SharedWorkoutEmptyError,
  SharedWorkoutTooLargeError,
  SHARED_WORKOUT_MAX_BYTES,
  type BuildInput,
  type SharedWorkoutPayload,
} from './sharedWorkout';

const fixture = (name: string): SharedWorkoutPayload =>
  JSON.parse(readFileSync(new URL(`../../docs/${name}`, import.meta.url), 'utf8')) as SharedWorkoutPayload;
const example = fixture('shared-workout.example.json');
const minimal = fixture('shared-workout.minimal.json');

type Row = [weight: number | null, reps: number, side?: 'left' | 'right'];

function ex(exerciseId: string, rows: Row[], extra: Partial<WorkoutExercise> = {}): WorkoutExercise {
  return {
    exerciseId,
    order: 0,
    notes: 'geheime notitie',
    sets: rows.map(([weight, reps, side], i): WorkoutSet => ({
      exerciseId,
      setNumber: i + 1,
      plannedReps: 10,
      plannedWeight: 77,
      actualReps: reps,
      weight,
      completed: true,
      skipped: false,
      ...(side ? { side } : {}),
    })),
    ...extra,
  };
}

function workout(exercises: WorkoutExercise[], extra: Partial<Workout> = {}): Workout {
  return {
    id: 'abcdefghijklmno',
    schemaId: 'schema123456789',
    schemaName: 'Beentraining',
    schemaDayId: 'day123456789012',
    schemaDayName: 'Dag A',
    exercises,
    status: 'completed',
    startedAt: new Date(2026, 10, 27, 18, 0),
    pausedAt: null,
    totalPausedMs: 3 * 60_000,
    completedAt: new Date(2026, 10, 27, 19, 5, 30),
    notes: 'trainingsnotitie',
    ...extra,
  } as Workout;
}

const epley = (sets: Row[]) => {
  const w = sets.filter(([weight, reps]) => (weight ?? 0) > 0 && reps > 0);
  return w.reduce((n, [weight, reps]) => n + calculate1RM(weight!, reps, 'epley'), 0) / w.length;
};

function comparison(todayAvg: number, previousAvg: number, repsDelta = 0, volumeDelta = 0): SessionComparison {
  return { improved: todayAvg > previousAvg, todayAvg, previousAvg, repsDelta, volumeDelta, rows: [] };
}

function result(index: number, exerciseId: string, extra: Partial<ExerciseResult>): ExerciseResult {
  return {
    exerciseId,
    index,
    completedSets: 0,
    comparison: null,
    improved: false,
    isPR: false,
    best1RM: 0,
    previousBest1RM: null,
    repRecords: [],
    ...extra,
  };
}

/** The training behind docs/shared-workout.example.json. */
function exampleInput(): BuildInput {
  const squat: Row[] = [[80, 8], [80, 8], [82.5, 6]];
  const legPress: Row[] = [[140, 10], [140, 10], [140, 9]];
  const legCurl: Row[] = [[40, 12], [40, 12], [40, 10]];
  const calf: Row[] = [[60, 15], [60, 15], [60, 12]];
  const bss: Row[] = [[20, 10, 'left'], [20, 10, 'right'], [20, 9, 'left'], [20, 9, 'right']];
  const w = workout([
    ex('squat', squat),
    ex('legpress', legPress),
    ex('legcurl', legCurl, { supersetGroup: 'g-1' }),
    ex('calf', calf, { supersetGroup: 'g-1' }),
    ex('bss', bss),
  ]);
  const squatAvg = epley(squat);
  const summary: WorkoutSummaryData = {
    exercises: [
      result(0, 'squat', {
        completedSets: 3,
        comparison: comparison(squatAvg, 95, 3, 175),
        improved: true,
        isPR: true,
        best1RM: calculate1RM(80, 8, 'epley'),
        previousBest1RM: 97,
      }),
      result(1, 'legpress', { completedSets: 3, best1RM: calculate1RM(140, 10, 'epley') }),
      result(2, 'legcurl', { completedSets: 3, comparison: comparison(epley(legCurl), epley(legCurl)) }),
      result(3, 'calf', { completedSets: 3, comparison: comparison(epley(calf), 89.1, -6, -180) }),
      result(4, 'bss', { completedSets: 4, comparison: comparison(epley(bss), 25, 1, 20), improved: true }),
    ],
    totalSets: 16,
    volume: 10475,
    volumeDelta: 450,
    comparableCount: 4,
    improvedCount: 2,
    prCount: 1,
    repRecordCount: 0,
  };
  const names: Record<string, string> = {
    squat: 'Squat',
    legpress: 'Leg press',
    legcurl: 'Leg curl',
    calf: 'Calf raise',
    bss: 'Bulgarian split squat',
  };
  return {
    workout: w,
    summary,
    nameOf: id => names[id] ?? id,
    consistency: { streakWeeks: 6, avgPerWeek: 3.2, windowWeeks: 8 },
    weekCount: 2,
    muscleVolume: new Map([
      ['hamstrings', 1360],
      ['quadriceps', 6595.4],
      ['calves', 2520],
    ]),
  };
}

describe('buildSharedWorkoutPayload', () => {
  it('builds the example fixture from the summary data', () => {
    const payload = buildSharedWorkoutPayload(exampleInput());
    const { muscleVolume, ...rest } = payload;
    const { muscleVolume: expectedMuscles, ...expectedRest } = example;
    expect(rest).toEqual(expectedRest);
    // Same groups as the fixture, but sorted descending on volume (contract 2.1).
    expect(muscleVolume).toEqual([...expectedMuscles!].sort((a, b) => b.volumeKg - a.volumeKg));
    expect(isSharedWorkoutPayload(payload)).toBe(true);
  });

  it('builds the minimal fixture from a real summary (free bodyweight training)', () => {
    const w = workout([ex('pushup', [[null, 20], [0, 15]])], {
      schemaId: null,
      schemaName: null,
      schemaDayId: null,
      schemaDayName: null,
      startedAt: new Date(2026, 10, 29, 7, 0),
      completedAt: new Date(2026, 10, 29, 7, 18, 59),
      totalPausedMs: 0,
    });
    const payload = buildSharedWorkoutPayload({
      workout: w,
      summary: summarizeWorkout(w, [w], 'epley'),
      nameOf: () => 'Push-up',
      consistency: null,
      weekCount: 0,
      muscleVolume: new Map(),
    });
    expect(payload).toEqual(minimal);
  });

  it('writes consistency (never the legacy streak), rounded and within bounds', () => {
    const input = exampleInput();
    const p = buildSharedWorkoutPayload({ ...input, consistency: { streakWeeks: 1, avgPerWeek: 2.04, windowWeeks: 1 } });
    expect(p.consistency).toEqual({ streakWeeks: 1, avgPerWeek: 2, windowWeeks: 1 });
    expect(p).not.toHaveProperty('streak');
    const big = buildSharedWorkoutPayload({ ...input, consistency: { streakWeeks: 5000, avgPerWeek: 500, windowWeeks: 8 } });
    expect(big.consistency).toEqual({ streakWeeks: 1000, avgPerWeek: 100, windowWeeks: 8 });
    const none = buildSharedWorkoutPayload({ ...input, consistency: { streakWeeks: 0, avgPerWeek: 0, windowWeeks: 0 } });
    expect(none).not.toHaveProperty('consistency');
  });

  it('never contains notes, ids, body weight, plan data or timestamps', () => {
    const json = JSON.stringify(buildSharedWorkoutPayload(exampleInput()));
    for (const forbidden of [
      'geheime notitie',
      'trainingsnotitie',
      'abcdefghijklmno',
      'schema123456789',
      'day123456789012',
      'g-1',
      '"squat"',
      'plannedReps',
      'plannedWeight',
      'restSeconds',
      'notes',
      'startedAt',
      'completedAt',
      'T18:',
      'bodyWeight',
      'userId',
      'owner',
    ]) {
      expect(json).not.toContain(forbidden);
    }
  });

  it('labels supersets in order and skips groups of one', () => {
    const w = workout([
      ex('a', [[50, 10]], { supersetGroup: 'x' }),
      ex('b', [[50, 10]], { supersetGroup: 'x' }),
      ex('c', [[50, 10]], { supersetGroup: 'solo' }),
      ex('d', [[50, 10], [50, 8]], { supersetGroup: 'y' }),
      ex('e', [[50, 10]], { supersetGroup: 'y' }),
      ex('f', [[50, 10]], { supersetGroup: 'y' }),
      // A member without completed sets drops out, leaving a "group" of one.
      ex('g', [[50, 10]], { supersetGroup: 'z' }),
      ex('h', [[50, 0]], { supersetGroup: 'z' }),
    ]);
    const payload = buildSharedWorkoutPayload({
      workout: w,
      summary: summarizeWorkout(w, [w], 'epley'),
      nameOf: id => id.toUpperCase(),
      consistency: null,
      weekCount: 0,
      muscleVolume: new Map(),
    });
    expect(payload.exercises.map(e => [e.name, e.superset])).toEqual([
      ['A', 'A'],
      ['B', 'A'],
      ['C', undefined],
      ['D', 'B'],
      ['E', 'B'],
      ['F', 'B'],
      ['G', undefined],
    ]);
    // Round = position of the set; a member with fewer sets just has fewer rows.
    expect(payload.exercises[3]!.sets.map(s => s.n)).toEqual([1, 2]);
    expect(payload.exercises[4]!.sets.map(s => s.n)).toEqual([1]);
    expect(isSharedWorkoutPayload(payload)).toBe(true);
  });

  it('gives both sides of a unilateral set the same number, also with a side missing', () => {
    const sets: Row[] = [[20, 10, 'left'], [22.5, 9, 'right'], [20, 8, 'left'], [20, 0, 'right'], [20, 7, 'left']];
    const we = ex('bss', sets);
    we.sets[3]!.completed = false;
    const w = workout([we]);
    const payload = buildSharedWorkoutPayload({
      workout: w,
      summary: summarizeWorkout(w, [w], 'epley'),
      nameOf: () => 'Lunge',
      consistency: null,
      weekCount: 0,
      muscleVolume: new Map(),
    });
    expect(payload.exercises[0]!.sets).toEqual([
      { n: 1, side: 'left', weight: 20, reps: 10 },
      { n: 1, side: 'right', weight: 22.5, reps: 9 },
      { n: 2, side: 'left', weight: 20, reps: 8 },
      { n: 3, side: 'left', weight: 20, reps: 7 },
    ]);
  });

  it('leaves out exercises without completed sets and refuses an empty training', () => {
    const skipped = ex('a', [[50, 10]]);
    skipped.sets[0]!.skipped = true;
    skipped.sets[0]!.completed = false;
    const w = workout([skipped, ex('b', [[60, 5]])]);
    const input: BuildInput = {
      workout: w,
      summary: summarizeWorkout(w, [w], 'epley'),
      nameOf: id => id,
      consistency: null,
      weekCount: 0,
      muscleVolume: new Map(),
    };
    const payload = buildSharedWorkoutPayload(input);
    expect(payload.exercises.map(e => e.name)).toEqual(['b']);
    expect(payload.totals.exercises).toBe(1);

    const empty = workout([skipped]);
    expect(() =>
      buildSharedWorkoutPayload({ ...input, workout: empty, summary: summarizeWorkout(empty, [empty], 'epley') }),
    ).toThrow(SharedWorkoutEmptyError);
  });

  it('cuts long lists and strings to the limits and marks it truncated', () => {
    const many = Array.from({ length: 65 }, (_, i) => ex(`e${i}`, Array.from({ length: 3 }, (): Row => [50, 10])));
    many[0] = ex('e0', Array.from({ length: 105 }, (): Row => [50, 10]));
    const w = workout(many, { schemaName: `Heel\u0007 lang  ${'x'.repeat(100)}` });
    const summary = summarizeWorkout(w, [w], 'epley');
    const payload = buildSharedWorkoutPayload({
      workout: w,
      summary,
      nameOf: id => `${id} ${'naam'.repeat(30)}`,
      consistency: null,
      weekCount: 0,
      muscleVolume: new Map(Array.from({ length: 35 }, (_, i) => [`m${i}`, i * 10] as [string, number])),
    });
    expect(payload.truncated).toBe(true);
    expect(payload.exercises).toHaveLength(60);
    expect(payload.exercises[0]!.sets).toHaveLength(100);
    expect(payload.muscleVolume).toHaveLength(30);
    expect(payload.title).toHaveLength(80);
    expect(payload.title.endsWith('…')).toBe(true);
    expect(payload.title.startsWith('Heel lang x')).toBe(true);
    expect(payload.exercises[0]!.name).toHaveLength(80);
    // Totals keep the real counts (exercises is capped at the 60 that are listed).
    expect(payload.totals.sets).toBe(summary.totalSets);
    expect(payload.totals.exercises).toBe(60);
    expect(isSharedWorkoutPayload(payload)).toBe(true);
  });

  it('refuses a payload that stays above 64 KiB after cutting', () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      ex(`e${i}`, Array.from({ length: 100 }, (_, j): Row => [100 + j / 10, 100 + j])),
    );
    const w = workout(many);
    expect(() =>
      buildSharedWorkoutPayload({
        workout: w,
        summary: summarizeWorkout(w, [w], 'epley'),
        nameOf: id => id,
        consistency: null,
        weekCount: 0,
        muscleVolume: new Map(),
      }),
    ).toThrow(SharedWorkoutTooLargeError);
    expect(SHARED_WORKOUT_MAX_BYTES).toBe(65536);
  });

  it('measures the size PocketBase stores: < > & count as \\u003c (6 bytes)', () => {
    // Found in the SHARE-R end-to-end run: 63.5 KB by JSON.stringify, 87.5 KB as PocketBase
    // stores it (Go escapes < > &), so the server refused it with a bare 400.
    const many = Array.from({ length: 60 }, (_, i) =>
      ex(`e${i}`, Array.from({ length: 26 }, (): Row => [100.5, 10])),
    );
    const w = workout(many);
    const input: BuildInput = {
      workout: w,
      summary: summarizeWorkout(w, [w], 'epley'),
      nameOf: () => '<'.repeat(80),
      consistency: null,
      weekCount: 0,
      muscleVolume: new Map(),
    };
    expect(() => buildSharedWorkoutPayload(input)).toThrow(SharedWorkoutTooLargeError);
    expect(payloadBytes({ a: '<&>' })).toBe(JSON.stringify({ a: '<&>' }).length + 15);
    expect(payloadBytes({ a: 'é' })).toBe(JSON.stringify({ a: 'é' }).length + 1);
  });

  it('keeps a tiny improvement above zero in the highlights', () => {
    const w = workout([ex('a', [[60, 10]])]);
    const input = exampleInput();
    const payload = buildSharedWorkoutPayload({
      ...input,
      workout: w,
      summary: {
        ...input.summary,
        exercises: [
          result(0, 'a', {
            completedSets: 1,
            comparison: comparison(80.02, 80, 0, 0),
            improved: true,
            isPR: true,
            best1RM: 80.02,
            previousBest1RM: 80,
          }),
        ],
      },
    });
    expect(payload.highlights.prs[0]!.deltaKg).toBe(0.1);
    expect(payload.highlights.improved[0]!.deltaKg).toBe(0.1);
    expect(payload.highlights.improved[0]!.repsDelta).toBeUndefined();
    expect(payload.exercises[0]!.avg1RMDeltaKg).toBe(0);
    expect(isSharedWorkoutPayload(payload)).toBe(true);
  });
});

describe('rep records and the share link', () => {
  it('a rep-record-only training keeps the honest headline in the payload', () => {
    const base = exampleInput();
    const input = { ...base, summary: { ...base.summary, prCount: 0, improvedCount: 0, repRecordCount: 1 } };
    const p = buildSharedWorkoutPayload(input);
    expect(p.headline.celebrate).toBe(false);
    expect(p.headline.title).toBe('Training voltooid');
  });
});

describe('isSharedWorkoutPayload', () => {
  it('accepts both fixtures', () => {
    expect(isSharedWorkoutPayload(example)).toBe(true);
    expect(isSharedWorkoutPayload(minimal)).toBe(true);
  });

  it('still accepts a payload from before `consistency` (legacy streak, no consistency)', () => {
    const legacy = structuredClone(example) as unknown as Record<string, unknown>;
    delete legacy.consistency;
    legacy.streak = 6;
    expect(isSharedWorkoutPayload(legacy)).toBe(true);
  });

  it('accepts a streak of 0 next to an average (no training in the week of asOf is impossible, but harmless)', () => {
    const copy = structuredClone(example) as unknown as Record<string, unknown>;
    copy.consistency = { streakWeeks: 0, avgPerWeek: 0.1, windowWeeks: 1 };
    expect(isSharedWorkoutPayload(copy)).toBe(true);
  });

  const variants: Array<[string, (p: Record<string, unknown>) => void]> = [
    ['an unknown top-level key', p => { p.notes = 'x'; }],
    ['an unknown exercise key', p => { (p.exercises as Record<string, unknown>[])[0]!.id = 'abc'; }],
    ['an unknown set key', p => { ((p.exercises as { sets: Record<string, unknown>[] }[])[0]!.sets[0]!).plannedReps = 8; }],
    ['another version', p => { p.v = 2; }],
    ['a non-existing date', p => { p.date = '2026-02-30'; }],
    ['a date with a time', p => { p.date = '2026-11-27T18:00'; }],
    ['a title over 80 characters', p => { p.title = 'x'.repeat(81); }],
    ['a control character in a name', p => { (p.exercises as { name: string }[])[0]!.name = 'a\u0007b'; }],
    ['no exercises', p => { p.exercises = []; }],
    ['a fractional rep count', p => { ((p.exercises as { sets: { reps: number }[] }[])[0]!.sets[0]!).reps = 8.5; }],
    ['two decimals in a weight', p => { ((p.exercises as { sets: { weight: number }[] }[])[0]!.sets[0]!).weight = 80.25; }],
    ['a lowercase superset label', p => { (p.exercises as { superset?: string }[])[2]!.superset = 'a'; }],
    ['a legacy streak of 1', p => { p.streak = 1; }],
    ['an unknown consistency key', p => { (p.consistency as Record<string, unknown>).schema = 'x'; }],
    ['an average of 0', p => { (p.consistency as { avgPerWeek: number }).avgPerWeek = 0; }],
    ['an average with two decimals', p => { (p.consistency as { avgPerWeek: number }).avgPerWeek = 3.25; }],
    ['a window of 9 weeks', p => { (p.consistency as { windowWeeks: number }).windowWeeks = 9; }],
    ['a fractional streak', p => { (p.consistency as { streakWeeks: number }).streakWeeks = 1.5; }],
    ['a consistency that is not an object', p => { p.consistency = 6; }],
    ['pr: false', p => { (p.exercises as { pr?: unknown }[])[0]!.pr = false; }],
    ['a 1RM on a new exercise', p => { (p.exercises as { avg1RMKg?: number }[])[1]!.avg1RMKg = 50; }],
    ['a non-positive PR delta', p => { (p.highlights as { prs: { deltaKg: number }[] }).prs[0]!.deltaKg = 0; }],
    ['a negative volume', p => { (p.totals as { volumeKg: number }).volumeKg = -1; }],
  ];
  for (const [label, mutate] of variants) {
    it(`rejects ${label}`, () => {
      const copy = structuredClone(example) as unknown as Record<string, unknown>;
      mutate(copy);
      expect(isSharedWorkoutPayload(copy)).toBe(false);
    });
  }

  it('rejects non-objects', () => {
    expect(isSharedWorkoutPayload(null)).toBe(false);
    expect(isSharedWorkoutPayload([])).toBe(false);
    expect(isSharedWorkoutPayload('x')).toBe(false);
  });
});

describe('cleanText', () => {
  it('drops control characters, collapses spaces and cuts at 80 with an ellipsis', () => {
    expect(cleanText('  a\u0000b   c\n', 80)).toBe('ab c');
    expect(cleanText('y'.repeat(100), 80)).toBe(`${'y'.repeat(79)}…`);
    // An emoji (surrogate pair) on the cut is dropped whole.
    expect(cleanText(`${'y'.repeat(78)}💪💪`, 80)).toBe(`${'y'.repeat(78)}…`);
  });
});
