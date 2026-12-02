import type { Exercise, Workout } from '../../../db/index';
import type { OneRMFormula } from '../hooks/useProgress';
import { getMuscleGroupById, getMuscleGroups } from '../db/muscles';
import { trainingConsistency } from './consistency';
import { allTimePRs, statsForWeek, volumePerMuscleGroup, type PRRecord } from './metrics';
import { newRepRecords, type NewRepRecord } from './repRecords';
import { weeklyStrengthIndex } from './strengthTrend';

/**
 * "Jouw week": a pure review of one week (Monday-Sunday, local calendar).
 *
 * Pure on purpose: no React, no DOM, no `Date.now()`, no storage; `now` is a
 * parameter. The Home card, the `/week` screen and (later) a notification text
 * built in the service worker all use these functions.
 *
 * Week definition (a choice, documented here and in CLAUDE.md): the review covers
 * the **running week** of `weekOf` (default `now`), Monday 00:00 up to and
 * including Sunday 23:59 local time. On Sunday 19:00 that is the week so far;
 * on Monday morning it is a (nearly) empty week, so a caller that wants "last
 * week" passes `weekOf` = a day in that week. There is no week selector.
 * Week borders use local calendar days (`setDate`), so a DST switch never moves a
 * training to another week.
 *
 * Only performed work counts: completed, not-deleted workouts (tombstones out)
 * and the central set predicates (warm-ups and bodyweight volume out).
 * A block that has nothing to say is `null` ("only show blocks with content").
 */

export interface WeekBounds {
  /** Monday 00:00 local. */
  start: Date;
  /** Next Monday 00:00 local (exclusive). */
  end: Date;
}

export function weekBounds(date: Date): WeekBounds {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  return { start, end };
}

export interface WeekTrainings {
  count: number;
  /** Trainings per week over the last 8 weeks up to the end of this week (or `now`), 1 decimal. */
  avgPerWeek: number;
  windowWeeks: number;
  /** Consecutive weeks with a training, counted back from this week. */
  streakWeeks: number;
}

export interface WeekVolume {
  kg: number;
  /** Volume of the week before (0 when there was none). */
  previousKg: number;
  /** Whole percent vs. the week before; null when the week before had no volume. */
  deltaPct: number | null;
}

export interface WeekRecords {
  /** New best estimated 1RM per exercise (only exercises with earlier weighted sets). */
  prs: PRRecord[];
  repRecords: NewRepRecord[];
  /** Distinct exercises with a PR and/or a rep record: the number to report. */
  exerciseCount: number;
}

export interface WeekStrength {
  /** Index of this week and of the week before (100 = first indexed week). */
  index: number;
  previousIndex: number;
  /** Change in percent, 1 decimal. */
  changePct: number;
}

export interface WeekMuscles {
  /** Trained groups, most volume first (secondary muscles at half credit). */
  trained: Array<{ id: string; name: string; volume: number }>;
  /** Global groups that got no work this week. */
  untrained: Array<{ id: string; name: string }>;
}

export interface WeekReview {
  weekStart: Date;
  weekEnd: Date;
  /** True when `now` is inside the week (it is not finished yet). */
  partial: boolean;
  trainings: WeekTrainings | null;
  volume: WeekVolume | null;
  records: WeekRecords | null;
  strength: WeekStrength | null;
  muscles: WeekMuscles | null;
}

export interface WeekReviewInput {
  /** All workouts (any status); filtered here. */
  workouts: readonly Workout[];
  /** Exercises by id, soft-deleted ones included (they only leave the strength index). */
  exercises: ReadonlyMap<string, Exercise>;
  formula: OneRMFormula;
  now: Date;
  /** A day inside the week to review; default `now`. */
  weekOf?: Date;
}

/** Weeks the strength index is built over (as the 6-month chart). */
const STRENGTH_PERIOD_WEEKS = 26;

const isValid = (w: Workout): boolean => w.status === 'completed' && !w.deleted;

export function weekReview(input: WeekReviewInput): WeekReview {
  const { exercises, formula, now } = input;
  const { start, end } = weekBounds(input.weekOf ?? now);
  const valid = input.workouts.filter(isValid);
  const inWeek = valid.filter(w => w.startedAt >= start && w.startedAt < end);
  const before = valid.filter(w => w.startedAt < start);
  const partial = now >= start && now < end;

  const base = { weekStart: start, weekEnd: end, partial };
  if (inWeek.length === 0) {
    return { ...base, trainings: null, volume: null, records: null, strength: null, muscles: null };
  }

  // 1. Trainings + consistency, as of the end of the week (or now / the newest training while it runs).
  const asOf = partial
    ? new Date(Math.max(now.getTime(), ...inWeek.map(w => w.startedAt.getTime())))
    : new Date(end.getTime() - 1);
  const c = trainingConsistency(valid, asOf, now);
  const trainings: WeekTrainings = {
    count: inWeek.length,
    avgPerWeek: c.avgPerWeek,
    windowWeeks: c.windowWeeks,
    streakWeeks: c.streakWeeks,
  };

  // 2. Volume vs. the week before.
  const kg = statsForWeek(inWeek, start).volume;
  const prevRef = new Date(start);
  prevRef.setDate(prevRef.getDate() - 7);
  // A running week is compared with the same point of the week before (not the whole week).
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - 7);
  const comparable = partial ? before.filter(w => w.startedAt <= cutoff) : before;
  const previousKg = statsForWeek(comparable, prevRef).volume;
  const volume: WeekVolume | null =
    kg > 0
      ? { kg, previousKg, deltaPct: previousKg > 0 ? Math.round(((kg - previousKg) / previousKg) * 100) : null }
      : null;

  // 3. Records: better than everything before this week; a first session is a starting point.
  const previousBest = new Map(allTimePRs(before, formula).map(p => [p.exerciseId, p.best1RM]));
  const prs = allTimePRs(inWeek, formula).filter(p => {
    const prev = previousBest.get(p.exerciseId);
    return prev !== undefined && p.best1RM > prev;
  });
  const sessionOfWeek: Workout = { ...inWeek[0]!, exercises: inWeek.flatMap(w => w.exercises) };
  const repRecs = newRepRecords(before, sessionOfWeek);
  const recordIds = new Set([...prs.map(p => p.exerciseId), ...repRecs.map(r => r.exerciseId)]);
  const records: WeekRecords | null =
    recordIds.size > 0 ? { prs, repRecords: repRecs, exerciseCount: recordIds.size } : null;

  // 4. Strength index: this week vs. the week before (null while either is a gap).
  const deleted = new Set([...exercises.values()].filter(e => e.deleted).map(e => e.id));
  const series = weeklyStrengthIndex(valid, formula, STRENGTH_PERIOD_WEEKS, start, { excludeExerciseIds: deleted });
  const cur = series[series.length - 1]?.index ?? null;
  const prev = series[series.length - 2]?.index ?? null;
  const strength: WeekStrength | null =
    cur !== null && prev !== null && prev > 0
      ? { index: cur, previousIndex: prev, changePct: Math.round((cur / prev - 1) * 1000) / 10 }
      : null;

  // 5. Muscle groups.
  const perGroup = volumePerMuscleGroup(inWeek, exercises as Map<string, Exercise>);
  const trained = [...perGroup.entries()]
    .map(([id, vol]) => ({ id, name: getMuscleGroupById(id)?.name ?? id, volume: vol }))
    .sort((a, b) => b.volume - a.volume);
  // Exercises may store global or detailed ids: a global group counts as trained when its own id
  // or a trained detailed muscle of the same category is present.
  const trainedCategories = new Set(
    trained.map(m => getMuscleGroupById(m.id)).filter(g => g?.level === 'detailed').map(g => g!.category),
  );
  const untrained = getMuscleGroups('global')
    .filter(g => !perGroup.has(g.id) && !trainedCategories.has(g.category))
    .map(g => ({ id: g.id, name: g.name }));
  const muscles: WeekMuscles | null = trained.length > 0 ? { trained, untrained } : null;

  return { ...base, trainings, volume, records, strength, muscles };
}

const signed = (n: number, text: string) => `${n < 0 ? '-' : '+'}${text}`;
const nl1 = (n: number) => n.toLocaleString('nl-NL', { maximumFractionDigits: 1 });

/**
 * One line for the notification and the hero. Counts and percentages only: no
 * weights, exercise names or habit names (it can show on a lock screen).
 * "Jouw week: 3 trainingen · volume +8% · 1 record · kracht +1,4%", empty parts left out.
 */
export function weekReviewSummary(review: WeekReview): string {
  if (!review.trainings) return 'Geen trainingen deze week';
  const parts = [`${review.trainings.count} ${review.trainings.count === 1 ? 'training' : 'trainingen'}`];
  if (review.volume?.deltaPct != null) {
    parts.push(`volume ${signed(review.volume.deltaPct, `${Math.abs(review.volume.deltaPct)}%`)}`);
  }
  if (review.records) {
    const n = review.records.exerciseCount;
    parts.push(`${n} ${n === 1 ? 'record' : 'records'}`);
  }
  if (review.strength && review.strength.changePct !== 0) {
    parts.push(`kracht ${signed(review.strength.changePct, `${nl1(Math.abs(review.strength.changePct))}%`)}`);
  }
  return `Jouw week: ${parts.join(' · ')}`;
}
