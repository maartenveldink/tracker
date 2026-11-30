import type { Workout } from '../../../db';
import { localDateKey } from './metrics';

export const MONTH_NAMES = [
  'januari', 'februari', 'maart', 'april', 'mei', 'juni',
  'juli', 'augustus', 'september', 'oktober', 'november', 'december',
];

export const MONTH_SHORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

export interface CalendarCell {
  /** Day of month, 1-based. */
  day: number;
  /** Local YYYY-MM-DD key (same format as `localDateKey`). */
  key: string;
}

export interface MonthRef {
  year: number;
  /** 0 = januari … 11 = december. */
  month: number;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Number of days in a month (handles leap years); `month` is 0-based. */
export function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

/**
 * Month grid with weeks starting on Monday. Each week has exactly 7 entries;
 * days outside the month are `null` (padding before the 1st / after the last).
 * Keys are built from the calendar numbers, never via UTC, so they match
 * `localDateKey` in every timezone.
 */
export function buildMonthGrid(year: number, month: number): (CalendarCell | null)[][] {
  const lead = (new Date(year, month, 1).getDay() + 6) % 7; // 0 = Monday
  const total = daysInMonth(year, month);
  const cells: (CalendarCell | null)[] = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= total; day++) {
    cells.push({ day, key: `${year}-${pad(month + 1)}-${pad(day)}` });
  }
  while (cells.length % 7 !== 0) cells.push(null);

  const weeks: (CalendarCell | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** Month `delta` months away from `ref`, rolling over year boundaries. */
export function shiftMonth(ref: MonthRef, delta: number): MonthRef {
  const index = ref.year * 12 + ref.month + delta;
  return { year: Math.floor(index / 12), month: ((index % 12) + 12) % 12 };
}

/** Workouts grouped by the local day they were started, each day oldest first. */
export function workoutsByDay(workouts: Workout[]): Map<string, Workout[]> {
  const map = new Map<string, Workout[]>();
  for (const w of workouts) {
    const key = localDateKey(w.startedAt);
    const list = map.get(key);
    if (list) list.push(w);
    else map.set(key, [w]);
  }
  for (const list of map.values()) {
    list.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  }
  return map;
}

/** Dutch long day label, e.g. "6 november" (or "6 november 2025" with `withYear`). */
export function formatDayLabel(key: string, withYear = false): string {
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return `${d} ${MONTH_NAMES[m - 1]}${withYear ? ` ${y}` : ''}`;
}

export interface MonthStats {
  /** Trainings started in the month. */
  trainings: number;
  /** Distinct days with at least one training (two trainings on a day = one day). */
  days: number;
}

/** Counts of trainings and trained days in `ref`, by local start date. */
export function monthStats(workouts: readonly Workout[], ref: MonthRef): MonthStats {
  const prefix = `${ref.year}-${pad(ref.month + 1)}-`;
  const days = new Set<string>();
  let trainings = 0;
  for (const w of workouts) {
    const key = localDateKey(w.startedAt);
    if (!key.startsWith(prefix)) continue;
    trainings++;
    days.add(key);
  }
  return { trainings, days: days.size };
}

/** "3 trainingen in november" / "2 dagen getraind". */
export function monthStatsText(stats: MonthStats, month: number): { trainings: string; days: string } {
  return {
    trainings: `${stats.trainings} ${stats.trainings === 1 ? 'training' : 'trainingen'} in ${MONTH_NAMES[month]}`,
    days: `${stats.days} ${stats.days === 1 ? 'dag' : 'dagen'} getraind`,
  };
}

/**
 * Average trainings per week in `ref`: `trainings × 7 / days`, one decimal.
 * - past month: `days` = days in the month (30 days = 4,3 weeks);
 * - running month: `days` = days elapsed up to and including today, but at least 7,
 *   so the first days of the month do not inflate the average;
 * - future month or no trainings in the month: `null` (nothing to show).
 * All trainings count (any schema, free ones too); callers pass completed, not-deleted ones.
 */
export function monthWeekAverage(workouts: readonly Workout[], ref: MonthRef, now: Date): number | null {
  const monthIndex = ref.year * 12 + ref.month;
  const nowIndex = now.getFullYear() * 12 + now.getMonth();
  if (monthIndex > nowIndex) return null;
  const { trainings } = monthStats(workouts, ref);
  if (trainings === 0) return null;
  const total = daysInMonth(ref.year, ref.month);
  const days = monthIndex === nowIndex ? Math.min(total, Math.max(7, now.getDate())) : total;
  return Math.round(((trainings * 7) / days) * 10) / 10;
}

/** "gem. 2,3× per week in november". */
export function monthWeekAverageText(average: number, month: number): string {
  const value = average.toLocaleString('nl-NL', { maximumFractionDigits: 1 });
  return `gem. ${value}× per week in ${MONTH_NAMES[month]}`;
}

export interface MonthlyWeekAverage extends MonthRef {
  /** Short Dutch month name, e.g. "nov". */
  label: string;
  /** Trainings per week in the month (see `monthWeekAverage`); 0 for a month without trainings. */
  average: number;
  trainings: number;
  /** The running month: counted up to and including today only. */
  partial: boolean;
}

/**
 * One entry per month for the last `months` months, oldest first, the last one being the
 * month of `now`. Same definition as `monthWeekAverage` for every month; months without
 * trainings get 0 (an empty bar is meaningful in a trend).
 */
export function monthlyWeekAverages(
  workouts: readonly Workout[],
  months: number,
  now: Date,
): MonthlyWeekAverage[] {
  const current: MonthRef = { year: now.getFullYear(), month: now.getMonth() };
  return Array.from({ length: months }, (_, i) => {
    const ref = shiftMonth(current, i - (months - 1));
    return {
      ...ref,
      label: MONTH_SHORT[ref.month]!,
      average: monthWeekAverage(workouts, ref, now) ?? 0,
      trainings: monthStats(workouts, ref).trainings,
      partial: ref.year === current.year && ref.month === current.month,
    };
  });
}

/** Mean of the monthly averages over the shown period, one decimal; null when nothing was trained. */
export function periodAverage(rows: readonly MonthlyWeekAverage[]): number | null {
  if (rows.every(r => r.trainings === 0) || rows.length === 0) return null;
  const sum = rows.reduce((total, r) => total + r.average, 0);
  return Math.round((sum / rows.length) * 10) / 10;
}

/**
 * Y-axis for the weekly-average chart: ~15% headroom above the highest bar so it is
 * never clipped, rounded up to a tidy step (0,5 up to 2; 1 up to 6; else 2), minimum 1.
 * `ticks` runs 0..max in that step.
 */
export function yAxisScale(values: readonly number[]): { max: number; ticks: number[] } {
  const peak = Math.max(0, ...values);
  const padded = Math.max(1, peak * 1.15);
  const step = padded <= 2 ? 0.5 : padded <= 6 ? 1 : 2;
  const max = Math.max(1, Math.ceil(padded / step - 1e-9) * step);
  const ticks: number[] = [];
  for (let t = 0; t <= max + 1e-9; t += step) ticks.push(Math.round(t * 10) / 10);
  return { max, ticks };
}
