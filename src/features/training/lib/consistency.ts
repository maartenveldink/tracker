import type { Workout } from '../../../db/index';
import { getISOWeek } from './metrics';

/** Length of the rolling window for the average, in weeks (56 days). */
export const CONSISTENCY_WINDOW_WEEKS = 8;
/** Upper bound for the average, so a data glitch never prints an absurd number. */
const MAX_AVG_PER_WEEK = 100;
const DAY_MS = 86_400_000;

export interface TrainingConsistency {
  /**
   * Consecutive ISO weeks (Mon-Sun) with at least one completed training, counted
   * back from the week of `asOf`. When that week has no training yet and it is
   * the running week (the week of `now`), counting starts at the week before.
   */
  streakWeeks: number;
  /** Completed trainings per week over the last `windowWeeks` weeks up to `asOf`, 1 decimal. */
  avgPerWeek: number;
  /**
   * Weeks the average is taken over: 8 (the last 56 days up to `asOf`), or fewer
   * when the first training is more recent (whole weeks since the first training,
   * at least 1), so a new user is not divided by weeks before they started.
   */
  windowWeeks: number;
}

/**
 * How consistently someone trains, as it was at `asOf`. Uses **all** trainings,
 * whatever the schema (also free trainings); only completed, not-deleted
 * trainings that started at or before `asOf` count. One pure source for Home,
 * the workout summary and the share link.
 */
export function trainingConsistency(
  workouts: readonly Workout[],
  asOf: Date,
  now: Date = new Date(),
): TrainingConsistency {
  const end = asOf.getTime();
  const counted = workouts.filter(
    w => w.status === 'completed' && !w.deleted && w.startedAt.getTime() <= end,
  );
  if (counted.length === 0) return { streakWeeks: 0, avgPerWeek: 0, windowWeeks: 0 };

  // Streak: walk back week by week with real dates, so year boundaries and
  // 53-week years need no special casing.
  const weeks = new Set(counted.map(w => getISOWeek(w.startedAt)));
  const cursor = new Date(end);
  if (!weeks.has(getISOWeek(cursor)) && getISOWeek(cursor) === getISOWeek(now)) {
    cursor.setDate(cursor.getDate() - 7);
  }
  let streakWeeks = 0;
  while (weeks.has(getISOWeek(cursor))) {
    streakWeeks++;
    cursor.setDate(cursor.getDate() - 7);
  }

  // Average over a rolling window of whole weeks ending at asOf: (asOf - windowWeeks*7d, asOf].
  const first = Math.min(...counted.map(w => w.startedAt.getTime()));
  const windowWeeks = Math.min(CONSISTENCY_WINDOW_WEEKS, Math.floor((end - first) / (7 * DAY_MS)) + 1);
  const windowStart = end - windowWeeks * 7 * DAY_MS;
  const inWindow = counted.filter(w => w.startedAt.getTime() > windowStart).length;
  const avgPerWeek = Math.round(Math.min(inWindow / windowWeeks, MAX_AVG_PER_WEEK) * 10) / 10;

  return { streakWeeks, avgPerWeek, windowWeeks };
}

/**
 * Consistency right now (Home). A training that starts slightly after `now`
 * (clock skew between synced devices) still counts: asOf is the later of now and
 * the newest training.
 */
export function currentConsistency(workouts: readonly Workout[], now: Date = new Date()): TrainingConsistency {
  let asOf = now.getTime();
  for (const w of workouts) {
    if (w.status === 'completed' && !w.deleted) asOf = Math.max(asOf, w.startedAt.getTime());
  }
  return trainingConsistency(workouts, new Date(asOf), now);
}

/** "3,2" / "3": Dutch decimal comma, at most one decimal. */
export function formatAvgPerWeek(avg: number): string {
  return avg.toLocaleString('nl-NL', { maximumFractionDigits: 1 });
}

/** "1 week op rij" / "12 weken op rij". */
export function streakText(weeks: number): string {
  return `${weeks} ${weeks === 1 ? 'week' : 'weken'} op rij`;
}

/** "gem. 3,2× per week (laatste 8 weken)" / "(laatste week)". */
export function averageText(c: Pick<TrainingConsistency, 'avgPerWeek' | 'windowWeeks'>): string {
  const window = c.windowWeeks === 1 ? 'laatste week' : `laatste ${c.windowWeeks} weken`;
  return `gem. ${formatAvgPerWeek(c.avgPerWeek)}× per week (${window})`;
}
