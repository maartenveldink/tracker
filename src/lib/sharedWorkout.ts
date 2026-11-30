import type { Workout, WorkoutSet } from '../db/index';
import { getMuscleGroupById } from '../features/training/db/muscles';
import { isCompletedSet } from '../features/training/lib/sets';
import { summaryHeadline, type WorkoutSummaryData } from '../features/training/lib/workoutSummary';
import { CONSISTENCY_WINDOW_WEEKS, type TrainingConsistency } from '../features/training/lib/consistency';

/**
 * Payload of a public share link (contract: `docs/shared-workout-format.md`, SHARE-0).
 * Built client-side from what the summary page already derives; the server only
 * reads it. Only whitelisted fields: no ids, notes, body weight, plan data or
 * timestamps with a time.
 */

export const SHARED_WORKOUT_VERSION = 1;
/** Max `JSON.stringify(payload)` size in UTF-8 bytes. */
export const SHARED_WORKOUT_MAX_BYTES = 65536;

export type SharedSetSide = 'left' | 'right';
export type SharedExerciseStatus = 'improved' | 'same' | 'worse' | 'new';

export interface SharedSet {
  /** Set number; the round in a superset; left and right of a unilateral set share it. */
  n: number;
  side?: SharedSetSide;
  weight: number;
  reps: number;
}

export interface SharedExercise {
  name: string;
  superset?: string;
  status: SharedExerciseStatus;
  pr?: true;
  avg1RMKg?: number;
  avg1RMDeltaKg?: number;
  sets: SharedSet[];
}

export interface SharedHighlightPR {
  exercise: string;
  oneRMKg: number;
  deltaKg: number;
}

export interface SharedHighlightImproved {
  exercise: string;
  deltaKg: number;
  repsDelta?: number;
  volumeDeltaKg?: number;
}

export interface SharedMuscleVolume {
  name: string;
  volumeKg: number;
}

/** How consistently the owner trains, as at this training, all schemas together (`lib/consistency.ts`). */
export interface SharedConsistency {
  streakWeeks: number;
  avgPerWeek: number;
  windowWeeks: number;
}

export interface SharedWorkoutPayload {
  v: 1;
  title: string;
  date: string;
  durationMin: number;
  headline: { celebrate: boolean; title: string; subline: string };
  totals: { sets: number; volumeKg: number; exercises: number };
  highlights: { prs: SharedHighlightPR[]; improved: SharedHighlightImproved[] };
  delta?: { volumeKg: number };
  /** Legacy (links made before `consistency`): weeks in a row, >= 2. No longer written. */
  streak?: number;
  weekCount?: number;
  consistency?: SharedConsistency;
  exercises: SharedExercise[];
  muscleVolume?: SharedMuscleVolume[];
  truncated?: true;
}

/** Thrown when a training has nothing to share (no completed set). */
export class SharedWorkoutEmptyError extends Error {
  constructor() {
    super('Er valt niets te delen: deze training heeft geen voltooide sets.');
    this.name = 'SharedWorkoutEmptyError';
  }
}

/** Thrown when the payload stays above 64 KiB after cutting the lists. */
export class SharedWorkoutTooLargeError extends Error {
  constructor() {
    super('Deze training is te groot om als link te delen. Deel hem als tekst.');
    this.name = 'SharedWorkoutTooLargeError';
  }
}

/** What the summary page already has; the builder adds no new calculations. */
export interface BuildInput {
  workout: Workout;
  /** `summarizeWorkout(workout, history, formula)`. */
  summary: WorkoutSummaryData;
  nameOf: (exerciseId: string) => string;
  /** `trainingConsistency(history, startedAt)`; sent when there is at least one training. */
  consistency: TrainingConsistency | null;
  /** `statsForWeek(upToThis, startedAt).sessions` when in the current week, else 0. */
  weekCount: number;
  /** `volumePerMuscleGroup([workout], exerciseMap)`. */
  muscleVolume: Map<string, number>;
}

// --- Limits (contract 2.4) ---

const MAX_TEXT = 80;
const MAX_SUBLINE = 160;
const MAX_EXERCISES = 60;
const MAX_SETS = 100;
const MAX_HIGHLIGHTS = 60;
const MAX_MUSCLES = 30;
const MAX_VOLUME = 10_000_000;
const MAX_ONE_RM = 10_000;
const MAX_AVG_PER_WEEK = 100;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
// eslint-disable-next-line no-control-regex
const CONTROL_ALL = /[\u0000-\u001f\u007f]/g;

/** Removes control characters, collapses whitespace and cuts at `max` with an ellipsis. */
export function cleanText(value: string, max: number): string {
  const clean = value.replace(CONTROL_ALL, '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  let cut = clean.slice(0, max - 1);
  // Never leave half of a surrogate pair (emoji) at the end.
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut}…`;
}

const round1 = (n: number) => {
  const r = Math.round(n * 10) / 10;
  return r === 0 ? 0 : r; // no -0 in JSON
};
const roundInt = (n: number) => {
  const r = Math.round(n);
  return r === 0 ? 0 : r;
};
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Bytes of the payload as PocketBase stores it (the limit its JSON field and the
 * create hook check): `JSON.stringify` in UTF-8, plus 5 bytes for every `<`, `>`
 * and `&`, which Go's JSON encoder writes as `<` etc. (U+2028/U+2029 never
 * reach this: `cleanText` turns them into spaces.)
 */
export function payloadBytes(value: unknown): number {
  const json = JSON.stringify(value);
  const escaped = json.match(/[<>&]/g)?.length ?? 0;
  return new TextEncoder().encode(json).length + 5 * escaped;
}

/**
 * Completed sets of one exercise as shared sets. `n` is the set's position
 * (= the round in a superset, `round i = set i of A + set i of B`); both sides
 * of a unilateral pair share the number of the pair.
 */
function sharedSets(sets: WorkoutSet[]): SharedSet[] {
  const numbers: number[] = [];
  let logical = 0;
  sets.forEach((s, i) => {
    if (s.side === undefined) {
      // Warm-ups never reach the list (not completed sets); numbers skip them.
      numbers.push(sets.slice(0, i + 1).filter(x => !x.warmup).length);
    } else if (s.side === 'right' && sets[i - 1]?.side === 'left') {
      numbers.push(numbers[i - 1]!);
    } else {
      numbers.push(++logical);
    }
  });
  const out: SharedSet[] = [];
  sets.forEach((s, i) => {
    if (!isCompletedSet(s)) return;
    out.push({
      n: clamp(numbers[i]!, 1, 1000),
      ...(s.side ? { side: s.side } : {}),
      weight: clamp(round1(s.weight ?? 0), 0, 1000),
      reps: clamp(Math.round(s.actualReps ?? 0), 0, 1000),
    });
  });
  return out;
}

const oneRM = (n: number) => clamp(round1(n), -MAX_ONE_RM, MAX_ONE_RM);
/** A positive difference never rounds to 0 (the summary shows "+<0,1"). */
const positive1 = (n: number) => clamp(Math.max(0.1, round1(n)), 0.1, MAX_ONE_RM);
const volume = (n: number) => clamp(roundInt(n), -MAX_VOLUME, MAX_VOLUME);

/**
 * Builds the share payload from the summary data. Cuts lists and strings to the
 * contract limits (setting `truncated`), throws `SharedWorkoutEmptyError` without
 * a completed set and `SharedWorkoutTooLargeError` when it stays above 64 KiB.
 */
export function buildSharedWorkoutPayload(input: BuildInput): SharedWorkoutPayload {
  const { workout, summary, nameOf } = input;
  let truncated = false;
  const name = (exerciseId: string) => cleanText(nameOf(exerciseId), MAX_TEXT) || 'Oefening';

  // Exercises with at least one completed set, in training order.
  const performed = workout.exercises
    .map((we, index) => ({ we, result: summary.exercises[index], sets: sharedSets(we.sets) }))
    .filter(e => e.sets.length > 0);
  if (performed.length === 0) throw new SharedWorkoutEmptyError();

  // Superset labels A..Z on adjacent members sharing a group (groups of 2+ only).
  const labels: Array<string | undefined> = performed.map(() => undefined);
  let groupCount = 0;
  for (let i = 0; i < performed.length; ) {
    const group = performed[i]!.we.supersetGroup;
    let j = i + 1;
    while (group && j < performed.length && performed[j]!.we.supersetGroup === group) j++;
    if (group && j - i >= 2) {
      if (groupCount < 26) {
        const label = String.fromCharCode(65 + groupCount);
        for (let k = i; k < j; k++) labels[k] = label;
      }
      groupCount++;
    }
    i = j;
  }

  let exercises: SharedExercise[] = performed.map(({ we, result, sets }, i) => {
    const c = result?.comparison ?? null;
    const status: SharedExerciseStatus = !c
      ? 'new'
      : c.improved
        ? 'improved'
        : c.todayAvg === c.previousAvg
          ? 'same'
          : 'worse';
    if (sets.length > MAX_SETS) truncated = true;
    const label = labels[i];
    return {
      name: name(we.exerciseId),
      ...(label ? { superset: label } : {}),
      status,
      ...(result?.isPR ? { pr: true as const } : {}),
      ...(c ? { avg1RMKg: oneRM(c.todayAvg), avg1RMDeltaKg: oneRM(c.todayAvg - c.previousAvg) } : {}),
      sets: sets.slice(0, MAX_SETS),
    };
  });
  if (exercises.length > MAX_EXERCISES) {
    truncated = true;
    exercises = exercises.slice(0, MAX_EXERCISES);
  }

  // Highlights in training order (the server shows them as is).
  let prs: SharedHighlightPR[] = summary.exercises
    .filter(r => r.isPR && r.previousBest1RM !== null)
    .map(r => ({
      exercise: name(r.exerciseId),
      oneRMKg: oneRM(r.best1RM),
      deltaKg: positive1(r.best1RM - r.previousBest1RM!),
    }));
  let improved: SharedHighlightImproved[] = summary.exercises.flatMap(r => {
    const c = r.comparison;
    if (!r.improved || !c) return [];
    return [{
      exercise: name(r.exerciseId),
      deltaKg: positive1(c.todayAvg - c.previousAvg),
      ...(c.repsDelta > 0 ? { repsDelta: Math.round(c.repsDelta) } : {}),
      volumeDeltaKg: volume(c.volumeDelta),
    }];
  });
  if (prs.length > MAX_HIGHLIGHTS) {
    truncated = true;
    prs = prs.slice(0, MAX_HIGHLIGHTS);
  }
  if (improved.length > MAX_HIGHLIGHTS) {
    truncated = true;
    improved = improved.slice(0, MAX_HIGHLIGHTS);
  }

  let muscleVolume: SharedMuscleVolume[] = Array.from(input.muscleVolume.entries())
    .map(([id, vol]) => ({
      name: cleanText(getMuscleGroupById(id)?.name ?? id, MAX_TEXT) || 'Spiergroep',
      volumeKg: clamp(roundInt(vol), 0, MAX_VOLUME),
    }))
    .sort((a, b) => b.volumeKg - a.volumeKg);
  if (muscleVolume.length > MAX_MUSCLES) {
    truncated = true;
    muscleVolume = muscleVolume.slice(0, MAX_MUSCLES);
  }

  const rawTitle = `${workout.schemaName ?? 'Vrije training'}${workout.schemaDayName ? ` - ${workout.schemaDayName}` : ''}`;
  const durationMs = workout.completedAt
    ? workout.completedAt.getTime() - workout.startedAt.getTime() - workout.totalPausedMs
    : 0;
  // The share payload has no rep-record highlight (contract v1), so the headline must not claim one.
  const headline = summaryHeadline({ ...summary, repRecordCount: 0 });

  const payload: SharedWorkoutPayload = {
    v: 1,
    title: cleanText(rawTitle, MAX_TEXT) || 'Training',
    date: localDate(workout.startedAt),
    durationMin: clamp(Math.floor(durationMs / 60000), 0, 1440),
    headline: {
      celebrate: headline.celebrate,
      title: cleanText(headline.title, MAX_TEXT) || 'Training voltooid',
      subline: cleanText(headline.subline, MAX_SUBLINE),
    },
    totals: {
      sets: clamp(summary.totalSets, 0, 6000),
      volumeKg: clamp(roundInt(summary.volume), 0, MAX_VOLUME),
      exercises: exercises.length,
    },
    highlights: { prs, improved },
    ...(summary.volumeDelta !== null ? { delta: { volumeKg: volume(summary.volumeDelta) } } : {}),
    ...(input.consistency && input.consistency.avgPerWeek > 0 && input.consistency.windowWeeks > 0
      ? {
          consistency: {
            streakWeeks: clamp(input.consistency.streakWeeks, 0, 1000),
            avgPerWeek: clamp(round1(input.consistency.avgPerWeek), 0.1, MAX_AVG_PER_WEEK),
            windowWeeks: clamp(input.consistency.windowWeeks, 1, CONSISTENCY_WINDOW_WEEKS),
          },
        }
      : {}),
    ...(input.weekCount > 0 ? { weekCount: Math.min(input.weekCount, 50) } : {}),
    exercises,
    ...(muscleVolume.length > 0 ? { muscleVolume } : {}),
    ...(truncated ? { truncated: true as const } : {}),
  };

  if (payloadBytes(payload) > SHARED_WORKOUT_MAX_BYTES) throw new SharedWorkoutTooLargeError();
  if (!isSharedWorkoutPayload(payload)) throw new Error('Kon de deellink niet opbouwen (ongeldige gegevens).');
  return payload;
}

// --- Strict validation (contract 2.4; unknown keys are rejected) ---

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function onlyKeys(o: Obj, required: string[], optional: string[] = []): boolean {
  const allowed = new Set([...required, ...optional]);
  return required.every(k => k in o && o[k] !== undefined) && Object.keys(o).every(k => allowed.has(k));
}

const isText = (v: unknown, min: number, max: number): v is string =>
  typeof v === 'string' && v.length >= min && v.length <= max && !CONTROL.test(v);

const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

const isDecimal1 = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' &&
  Number.isFinite(v) &&
  v >= min &&
  v <= max &&
  Math.abs(Math.round(v * 10) - v * 10) < 1e-6;

const optional = (o: Obj, key: string, check: (v: unknown) => boolean) => !(key in o) || check(o[key]);

const isArray = (v: unknown, min: number, max: number, item: (x: unknown) => boolean): boolean =>
  Array.isArray(v) && v.length >= min && v.length <= max && v.every(item);

function isDate(v: unknown): boolean {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function isSet(v: unknown): boolean {
  if (!isObj(v) || !onlyKeys(v, ['n', 'weight', 'reps'], ['side'])) return false;
  return (
    isInt(v.n, 1, 1000) &&
    optional(v, 'side', s => s === 'left' || s === 'right') &&
    isDecimal1(v.weight, 0, 1000) &&
    isInt(v.reps, 0, 1000)
  );
}

function isExercise(v: unknown): boolean {
  if (!isObj(v) || !onlyKeys(v, ['name', 'status', 'sets'], ['superset', 'pr', 'avg1RMKg', 'avg1RMDeltaKg'])) {
    return false;
  }
  const status = v.status;
  if (status !== 'improved' && status !== 'same' && status !== 'worse' && status !== 'new') return false;
  if (status === 'new' && ('avg1RMKg' in v || 'avg1RMDeltaKg' in v)) return false;
  return (
    isText(v.name, 1, MAX_TEXT) &&
    optional(v, 'superset', s => typeof s === 'string' && /^[A-Z]$/.test(s)) &&
    optional(v, 'pr', p => p === true) &&
    optional(v, 'avg1RMKg', n => isDecimal1(n, -MAX_ONE_RM, MAX_ONE_RM)) &&
    optional(v, 'avg1RMDeltaKg', n => isDecimal1(n, -MAX_ONE_RM, MAX_ONE_RM)) &&
    isArray(v.sets, 1, MAX_SETS, isSet)
  );
}

const isPositive1 = (n: unknown) => isDecimal1(n, -MAX_ONE_RM, MAX_ONE_RM) && (n as number) > 0;

function isPR(v: unknown): boolean {
  return (
    isObj(v) &&
    onlyKeys(v, ['exercise', 'oneRMKg', 'deltaKg']) &&
    isText(v.exercise, 1, MAX_TEXT) &&
    isDecimal1(v.oneRMKg, -MAX_ONE_RM, MAX_ONE_RM) &&
    isPositive1(v.deltaKg)
  );
}

function isImproved(v: unknown): boolean {
  return (
    isObj(v) &&
    onlyKeys(v, ['exercise', 'deltaKg'], ['repsDelta', 'volumeDeltaKg']) &&
    isText(v.exercise, 1, MAX_TEXT) &&
    isPositive1(v.deltaKg) &&
    optional(v, 'repsDelta', n => isInt(n, 1, 100_000)) &&
    optional(v, 'volumeDeltaKg', n => isInt(n, -MAX_VOLUME, MAX_VOLUME))
  );
}

function isMuscle(v: unknown): boolean {
  return (
    isObj(v) && onlyKeys(v, ['name', 'volumeKg']) && isText(v.name, 1, MAX_TEXT) && isInt(v.volumeKg, 0, MAX_VOLUME)
  );
}

/** Strict check of a payload against the contract (also the size limit). */
export function isSharedWorkoutPayload(value: unknown): value is SharedWorkoutPayload {
  if (!isObj(value)) return false;
  const v = value;
  if (
    !onlyKeys(
      v,
      ['v', 'title', 'date', 'durationMin', 'headline', 'totals', 'highlights', 'exercises'],
      ['delta', 'streak', 'weekCount', 'consistency', 'muscleVolume', 'truncated'],
    )
  ) {
    return false;
  }
  const { headline, totals, highlights, delta, consistency } = v;
  const ok =
    v.v === SHARED_WORKOUT_VERSION &&
    isText(v.title, 1, MAX_TEXT) &&
    isDate(v.date) &&
    isInt(v.durationMin, 0, 1440) &&
    isObj(headline) &&
    onlyKeys(headline, ['celebrate', 'title', 'subline']) &&
    typeof headline.celebrate === 'boolean' &&
    isText(headline.title, 1, MAX_TEXT) &&
    isText(headline.subline, 0, MAX_SUBLINE) &&
    isObj(totals) &&
    onlyKeys(totals, ['sets', 'volumeKg', 'exercises']) &&
    isInt(totals.sets, 0, 6000) &&
    isInt(totals.volumeKg, 0, MAX_VOLUME) &&
    isInt(totals.exercises, 0, MAX_EXERCISES) &&
    isObj(highlights) &&
    onlyKeys(highlights, ['prs', 'improved']) &&
    isArray(highlights.prs, 0, MAX_HIGHLIGHTS, isPR) &&
    isArray(highlights.improved, 0, MAX_HIGHLIGHTS, isImproved) &&
    optional(v, 'delta', () => isObj(delta) && onlyKeys(delta, ['volumeKg']) && isInt(delta.volumeKg, -MAX_VOLUME, MAX_VOLUME)) &&
    optional(v, 'streak', n => isInt(n, 2, 1000)) &&
    optional(v, 'weekCount', n => isInt(n, 1, 50)) &&
    optional(
      v,
      'consistency',
      () =>
        isObj(consistency) &&
        onlyKeys(consistency, ['streakWeeks', 'avgPerWeek', 'windowWeeks']) &&
        isInt(consistency.streakWeeks, 0, 1000) &&
        isDecimal1(consistency.avgPerWeek, 0.1, MAX_AVG_PER_WEEK) &&
        isInt(consistency.windowWeeks, 1, CONSISTENCY_WINDOW_WEEKS),
    ) &&
    isArray(v.exercises, 1, MAX_EXERCISES, isExercise) &&
    optional(v, 'muscleVolume', m => isArray(m, 0, MAX_MUSCLES, isMuscle)) &&
    optional(v, 'truncated', t => t === true);
  return ok && payloadBytes(v) <= SHARED_WORKOUT_MAX_BYTES;
}
