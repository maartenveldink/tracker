import type { Workout } from '../../../db/index';
import { calculate1RM, type OneRMFormula } from '../hooks/useProgress';
import { getISOWeek } from './metrics';
import { effectiveSets } from './repRecords';

/**
 * Strength index vs. trainings per week (pure, derived from workouts; no data model).
 *
 * Why an index and not a sum/average of 1RMs: lifts differ a lot in weight and the mix of
 * exercises differs per week, so a plain sum would jump with the exercise mix. Choices:
 * - Per exercise and week: the best estimated 1RM of the performed, weighted working sets
 *   (`effectiveSets` = `isWeightedSet`: warm-ups and bodyweight never count; a unilateral
 *   pair counts with its weaker side). Deleted workouts / tombstones are skipped, and so
 *   are the ids in `excludeExerciseIds` (soft-deleted exercises) in the "all" view.
 * - Only data inside the shown period is used. Per exercise the baseline is its best 1RM
 *   in its first 4 weeks (counted from its own first logged week, so an exercise that
 *   starts halfway gets its own baseline). An exercise with fewer than 3 logged weeks in
 *   the period is left out (too noisy to call a trend).
 * - A week's raw value = mean over the exercises of (latest 1RM within the 3-week window
 *   ending that week) / baseline. The window means a week without a given exercise is no
 *   gap; an exercise not trained for 3 weeks drops out of that week's mean; an exercise
 *   that has not started yet is not in the mean either.
 * - A week needs data from at least `minExercises` exercises (2 for "all", 1 for a single
 *   exercise), else the index is null (a gap in the line).
 * - The raw series is scaled so that the first week with an index is exactly 100.
 * - Known limitation: when the exercise mix changes (an exercise enters or leaves the window)
 *   the mean can shift without a real strength change; the 3-week window also makes
 *   neighbouring blocks overlap a little. The insight is therefore only an indication.
 * - The running week is `partial`: shown, but never used for the insight or "sinds start".
 *   Trainings per week count every completed, not-deleted training, whatever the filter.
 */

export const INDEX_WINDOW_WEEKS = 3;
export const BASELINE_WEEKS = 4;
export const MIN_LOGGED_WEEKS = 3;
export const BLOCK_WEEKS = 4;
export const MIN_INSIGHT_WEEKS = 12;
export const MIN_CHART_WEEKS = 4;

export interface StrengthWeek {
  /** ISO week key "2026-W45". */
  key: string;
  /** Monday (local) of the week. */
  start: Date;
  /** Completed trainings in the week. */
  trainings: number;
  /** Strength index (100 = first indexed week); null when too little data. */
  index: number | null;
  /** Number of exercises in the index of this week. */
  exercises: number;
  /** The running week of `now`. */
  partial: boolean;
}

export interface StrengthIndexOptions {
  /** Only this exercise (single view). */
  exerciseId?: string;
  /** Exercises left out of the "all" view (soft-deleted ones). */
  excludeExerciseIds?: ReadonlySet<string>;
  minExercises?: number;
}

function mondayOf(d: Date): Date {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
  return m;
}

export function weekStarts(periodWeeks: number, now: Date): Date[] {
  const current = mondayOf(now);
  return Array.from({ length: periodWeeks }, (_, i) => {
    const m = new Date(current);
    m.setDate(m.getDate() - 7 * (periodWeeks - 1 - i));
    return m;
  });
}

function validWorkouts(workouts: readonly Workout[]): Workout[] {
  return workouts.filter(w => !w.deleted && w.status === 'completed');
}

/** Completed trainings per week for the last `periodWeeks` weeks, oldest first. */
export function weeklyTrainingCounts(
  workouts: readonly Workout[],
  periodWeeks: number,
  now: Date,
): Array<{ key: string; start: Date; trainings: number; partial: boolean }> {
  const starts = weekStarts(periodWeeks, now);
  const counts = new Map<string, number>();
  for (const w of validWorkouts(workouts)) {
    const k = getISOWeek(w.startedAt);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const currentKey = getISOWeek(now);
  return starts.map(start => {
    const key = getISOWeek(start);
    return { key, start, trainings: counts.get(key) ?? 0, partial: key === currentKey };
  });
}

export function weeklyStrengthIndex(
  workouts: readonly Workout[],
  formula: OneRMFormula,
  periodWeeks: number,
  now: Date,
  options: StrengthIndexOptions = {},
): StrengthWeek[] {
  const base = weeklyTrainingCounts(workouts, periodWeeks, now);
  const weekIdx = new Map(base.map((w, i) => [w.key, i]));
  const minExercises = options.minExercises ?? (options.exerciseId ? 1 : 2);

  // exerciseId -> best 1RM per week index
  const best = new Map<string, Map<number, number>>();
  for (const w of validWorkouts(workouts)) {
    const wi = weekIdx.get(getISOWeek(w.startedAt));
    if (wi === undefined) continue;
    for (const ex of w.exercises) {
      if (options.exerciseId && ex.exerciseId !== options.exerciseId) continue;
      if (options.excludeExerciseIds?.has(ex.exerciseId)) continue;
      let top = 0;
      for (const s of effectiveSets(ex.sets)) top = Math.max(top, calculate1RM(s.weight, s.reps, formula));
      if (top <= 0) continue;
      const perWeek = best.get(ex.exerciseId) ?? new Map<number, number>();
      perWeek.set(wi, Math.max(perWeek.get(wi) ?? 0, top));
      best.set(ex.exerciseId, perWeek);
    }
  }

  const series: Array<{ values: Map<number, number>; baseline: number }> = [];
  for (const perWeek of best.values()) {
    if (perWeek.size < MIN_LOGGED_WEEKS) continue;
    const first = Math.min(...perWeek.keys());
    let baseline = 0;
    for (const [wi, v] of perWeek) if (wi < first + BASELINE_WEEKS) baseline = Math.max(baseline, v);
    series.push({ values: perWeek, baseline });
  }

  const raw = base.map((_, wi) => {
    const ratios: number[] = [];
    for (const s of series) {
      for (let back = 0; back < INDEX_WINDOW_WEEKS && wi - back >= 0; back++) {
        const v = s.values.get(wi - back);
        if (v !== undefined) {
          ratios.push(v / s.baseline);
          break;
        }
      }
    }
    return ratios.length >= minExercises && ratios.length > 0
      ? { value: ratios.reduce((a, b) => a + b, 0) / ratios.length, exercises: ratios.length }
      : { value: null, exercises: 0 };
  });

  const anchor = raw.find(r => r.value !== null)?.value ?? null;
  return base.map((b, i) => ({
    ...b,
    index: raw[i]!.value !== null && anchor ? Math.round((raw[i]!.value! / anchor) * 1000) / 10 : null,
    exercises: raw[i]!.exercises,
  }));
}

/** Weeks with an index (the chart needs `MIN_CHART_WEEKS` of them to be worth showing). */
export function indexedWeekCount(weeks: readonly StrengthWeek[]): number {
  return weeks.filter(w => w.index !== null).length;
}

/** Percent change from the first indexed week (100) to the last complete indexed week; null when < 2 points. */
export function changeSinceStart(weeks: readonly StrengthWeek[]): number | null {
  const complete = weeks.filter(w => w.index !== null && !w.partial);
  if (complete.length < 2) return null;
  return Math.round((complete[complete.length - 1]!.index! - complete[0]!.index!) / complete[0]!.index! * 1000) / 10;
}

const nl = (n: number) => Math.abs(n).toLocaleString('nl-NL', { maximumFractionDigits: 1, minimumFractionDigits: 0 });

/** "+8% sinds start", "−3% sinds start", "0% sinds start". */
export function sinceStartText(change: number): string {
  const sign = change > 0 ? '+' : change < 0 ? '−' : '';
  return `${sign}${nl(change)}% sinds start`;
}

export interface FrequencyGroup {
  /** 2 = two or fewer per week, 3, 4 = four or more. */
  frequency: 2 | 3 | 4;
  blocks: number;
  /** Mean index change per block of 4 weeks, in percent. */
  averageChange: number;
}

export type FrequencyInsight =
  | { status: 'too-short' }
  | { status: 'no-contrast' }
  | { status: 'ok'; groups: FrequencyGroup[] };

/**
 * "What works for you": complete weeks only, from the first indexed week. Consecutive blocks
 * of 4 weeks; a block's change = index at its last week vs. the index just before the block
 * (the last week of the previous block, or the first indexed week for the first block), and its
 * frequency = mean trainings per week in the block, rounded and grouped as <=2 / 3 / >=4.
 * Blocks without an index at either end are skipped. Needs >= 12 complete weeks, groups with
 * >= 2 blocks, and >= 2 such groups; otherwise there is nothing honest to say.
 */
export function frequencyInsight(weeks: readonly StrengthWeek[]): FrequencyInsight {
  const complete = weeks.filter(w => !w.partial);
  const firstIdx = complete.findIndex(w => w.index !== null);
  if (firstIdx < 0) return { status: 'too-short' };
  const span = complete.slice(firstIdx);
  if (span.length < MIN_INSIGHT_WEEKS) return { status: 'too-short' };

  const buckets = new Map<2 | 3 | 4, number[]>();
  for (let start = 0; start + BLOCK_WEEKS < span.length; start += BLOCK_WEEKS) {
    const before = span[start]!.index;
    const block = span.slice(start + 1, start + 1 + BLOCK_WEEKS);
    const after = block[block.length - 1]!.index;
    if (before === null || after === null) continue;
    const mean = block.reduce((s, w) => s + w.trainings, 0) / BLOCK_WEEKS;
    const rounded = Math.round(mean);
    const frequency = rounded <= 2 ? 2 : rounded === 3 ? 3 : 4;
    buckets.set(frequency, [...(buckets.get(frequency) ?? []), (after / before - 1) * 100]);
  }

  const groups: FrequencyGroup[] = [...buckets.entries()]
    .filter(([, changes]) => changes.length >= 2)
    .map(([frequency, changes]) => ({
      frequency,
      blocks: changes.length,
      averageChange: Math.round((changes.reduce((a, b) => a + b, 0) / changes.length) * 10) / 10,
    }))
    .sort((a, b) => a.frequency - b.frequency);

  return groups.length >= 2 ? { status: 'ok', groups } : { status: 'no-contrast' };
}

/** "Bij 3 trainingen per week: gemiddeld +2,1% per 4 weken (5 blokken)". */
export function frequencyGroupText(g: FrequencyGroup): string {
  const who = g.frequency === 2 ? 'Bij 2 of minder trainingen per week' : g.frequency === 4 ? 'Bij 4 of meer trainingen per week' : 'Bij 3 trainingen per week';
  const sign = g.averageChange > 0 ? '+' : g.averageChange < 0 ? '−' : '';
  return `${who}: gemiddeld ${sign}${nl(g.averageChange)}% per 4 weken (${g.blocks} blokken)`;
}

export const INSIGHT_DISCLAIMER =
  'Dit is een verband in jouw eigen data, geen bewijs van oorzaak; slaap, voeding, deloads en gewichtskeuze spelen ook mee.';
export const INSIGHT_NO_CONTRAST = 'Nog te weinig verschil in frequentie om iets te zeggen.';
export const INSIGHT_TOO_SHORT = 'Nog te weinig weken data (minstens 12) om een verband te zien.';
