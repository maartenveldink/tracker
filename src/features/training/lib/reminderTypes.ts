/**
 * Reminder kinds beyond the training reminder (TODO 8): `habits`, `weigh`, `streak`
 * and `weekReview`. Pure on purpose: no React, DOM, `Date.now()`, storage or Dexie;
 * `now` and everything the rules need are parameters, so the server (TODO 9) can
 * mirror them and the service worker (TODO 10) can bundle them. `dueReminders` is the
 * one decision function: for one `now` it returns the kinds that are due.
 *
 * Day logic uses the *local* calendar of the `Date`s passed in (never 24h
 * arithmetic), so midnight and DST changeovers behave. Weekday convention: 0 = Monday
 * … 6 = Sunday. At most one reminder per kind per local day; `weigh`, `streak` and
 * `weekReview` are only due on their chosen weekday, so that is also one per week.
 */
import { shouldRemind, normalizeReminderDays, normalizeReminderTime } from './reminders';

export type ReminderKind = 'training' | 'habits' | 'weigh' | 'streak' | 'weekReview';
export const NEW_REMINDER_KINDS = ['habits', 'weigh', 'streak', 'weekReview'] as const;
export type NewReminderKind = (typeof NEW_REMINDER_KINDS)[number];

/**
 * IndexedDB database of the push service worker (TODO 10, `src/sw/pushSw.ts`): the local day per
 * kind it last named in a notification (a service worker has no localStorage). Separate from the
 * app's `TrackerDB`, so the worker never touches the app schema; `clearAllData()` deletes it.
 */
export const PUSH_SW_SHOWN_DB = 'tracker-push-sw';

/** Minimum weeks in a row before the streak reminder is worth sending. */
export const MIN_STREAK_WEEKS = 2;

export const DEFAULT_HABITS_TIME = '20:00';
export const DEFAULT_WEIGH_DAY = 0; // Monday
export const DEFAULT_WEIGH_TIME = '08:00';
export const DEFAULT_STREAK_DAY = 4; // Friday
export const DEFAULT_STREAK_TIME = '18:00';
export const DEFAULT_WEEKREVIEW_DAY = 6; // Sunday
export const DEFAULT_WEEKREVIEW_TIME = '19:00';

export function normalizeReminderDay(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 6 ? value : fallback;
}

function timeOr(value: unknown, fallback: string): string {
  // `normalizeReminderTime` falls back to the training default, so check validity first.
  return typeof value === 'string' && normalizeReminderTime(value) === value ? value : fallback;
}

/**
 * The reminder part of the settings row (field names = `AppSettings`). All optional:
 * a row saved before they existed has none of them, everything is then off.
 */
export interface ReminderSettingsInput {
  reminderEnabled?: boolean;
  reminderDays?: number[];
  reminderTime?: string;
  habitsReminderEnabled?: boolean;
  habitsReminderTime?: string;
  weighReminderEnabled?: boolean;
  weighReminderDay?: number;
  weighReminderTime?: string;
  streakReminderEnabled?: boolean;
  streakReminderDay?: number;
  streakReminderTime?: string;
  weekReviewReminderEnabled?: boolean;
  weekReviewReminderDay?: number;
  weekReviewReminderTime?: string;
}

/** Normalised copy: flags are strictly `true`, days 0-6, times `HH:MM`, defaults filled in. */
export function normalizeReminderSettings(s: ReminderSettingsInput) {
  return {
    reminderEnabled: s.reminderEnabled === true,
    reminderDays: normalizeReminderDays(s.reminderDays),
    reminderTime: normalizeReminderTime(s.reminderTime),
    habitsReminderEnabled: s.habitsReminderEnabled === true,
    habitsReminderTime: timeOr(s.habitsReminderTime, DEFAULT_HABITS_TIME),
    weighReminderEnabled: s.weighReminderEnabled === true,
    weighReminderDay: normalizeReminderDay(s.weighReminderDay, DEFAULT_WEIGH_DAY),
    weighReminderTime: timeOr(s.weighReminderTime, DEFAULT_WEIGH_TIME),
    streakReminderEnabled: s.streakReminderEnabled === true,
    streakReminderDay: normalizeReminderDay(s.streakReminderDay, DEFAULT_STREAK_DAY),
    streakReminderTime: timeOr(s.streakReminderTime, DEFAULT_STREAK_TIME),
    weekReviewReminderEnabled: s.weekReviewReminderEnabled === true,
    weekReviewReminderDay: normalizeReminderDay(s.weekReviewReminderDay, DEFAULT_WEEKREVIEW_DAY),
    weekReviewReminderTime: timeOr(s.weekReviewReminderTime, DEFAULT_WEEKREVIEW_TIME),
  };
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** Local YYYY-MM-DD (same value as `toISODate`, kept here so the module stays dependency-free). */
export function localDayKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Whether `time` (`HH:MM`) has passed on the local clock of `now`. Invalid time = never. */
function timePassed(now: Date, time: string): boolean {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!m) return false;
  return now.getHours() * 60 + now.getMinutes() >= Number(m[1]) * 60 + Number(m[2]);
}

/** Monday 00:00 local of the week of `date`, and the next Monday (exclusive). Same as `weekBounds` in weekReview.ts, local so this file has no Dexie-importing dependency. */
function weekBounds(date: Date): { start: Date; end: Date } {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  return { start, end };
}

const weekdayOfDate = (d: Date): number => (d.getDay() + 6) % 7;

/** Facts the rules need, derived by the caller from habits, weights and trainings. */
export interface ReminderFacts {
  /** Start of the most recent completed training (any schema), or null. */
  lastTrainedAt: Date | null;
  /** Habits scheduled today and not yet done (see `countOpenHabits`). */
  openHabitsCount: number;
  /** A body weight is logged in the running week (see `hasWeightInWeek`). */
  weighedThisWeek: boolean;
  /** Weeks in a row with a training, counted back from the week *before* the running week (see `streakFacts`). */
  streakWeeks: number;
  /** At least one completed training in the running week. */
  trainedThisWeek: boolean;
}

export interface DueRemindersInput extends ReminderFacts {
  now: Date;
  settings: ReminderSettingsInput;
  /** Local YYYY-MM-DD of the last reminder per kind (device-local store, see `lib/reminderStorage.ts`). */
  lastRemindedOn: Partial<Record<ReminderKind, string | null>>;
}

/** Kinds due right now for this `now`, in a fixed order. Nothing is due without its switch on. */
export function dueReminders(input: DueRemindersInput): ReminderKind[] {
  const { now } = input;
  const s = normalizeReminderSettings(input.settings);
  const today = localDayKey(now);
  const done = (k: ReminderKind) => input.lastRemindedOn[k] === today;
  const weekday = weekdayOfDate(now);
  const due: ReminderKind[] = [];

  if (
    s.reminderEnabled &&
    shouldRemind({
      now,
      reminderDays: s.reminderDays,
      reminderTime: s.reminderTime,
      lastTrainedAt: input.lastTrainedAt,
      openHabitsCount: input.openHabitsCount,
      alreadyRemindedToday: done('training'),
    })
  ) {
    due.push('training');
  }
  // Every day at the fixed time, only while scheduled habits are still open today.
  if (s.habitsReminderEnabled && !done('habits') && timePassed(now, s.habitsReminderTime) && input.openHabitsCount > 0) {
    due.push('habits');
  }
  if (
    s.weighReminderEnabled &&
    !done('weigh') &&
    weekday === s.weighReminderDay &&
    timePassed(now, s.weighReminderTime) &&
    !input.weighedThisWeek
  ) {
    due.push('weigh');
  }
  if (
    s.streakReminderEnabled &&
    !done('streak') &&
    weekday === s.streakReminderDay &&
    timePassed(now, s.streakReminderTime) &&
    input.streakWeeks >= MIN_STREAK_WEEKS &&
    !input.trainedThisWeek
  ) {
    due.push('streak');
  }
  if (s.weekReviewReminderEnabled && !done('weekReview') && weekday === s.weekReviewReminderDay && timePassed(now, s.weekReviewReminderTime)) {
    due.push('weekReview');
  }
  return due;
}

// --- Deriving the facts (pure helpers for the callers) ---

/** Number of habits scheduled today that are not done yet. `isDone`/`isScheduled` come from `habits/lib/schedule`. */
export function countOpenHabits<H extends { id: string }>(
  habits: readonly H[],
  valueByHabit: ReadonlyMap<string, number>,
  isScheduled: (habit: H) => boolean,
  isDone: (habit: H, value: number | undefined) => boolean,
): number {
  return habits.filter(h => isScheduled(h) && !isDone(h, valueByHabit.get(h.id))).length;
}

/** Whether one of the `YYYY-MM-DD` dates falls in the Monday-Sunday week of `now`. */
export function hasWeightInWeek(dates: readonly string[], now: Date): boolean {
  const { start, end } = weekBounds(now);
  const from = localDayKey(start);
  const to = localDayKey(end); // exclusive
  return dates.some(d => d >= from && d < to);
}

/**
 * Streak facts from the start times of completed, not-deleted trainings. `streakWeeks` counts
 * consecutive weeks with a training back from the week before the running one (what is at
 * stake when this week stays empty); `trainedThisWeek` says whether this week already has one.
 * Weeks are local Monday-Sunday weeks, stepped by calendar days so DST never shifts a week.
 */
export function streakFacts(startedAts: readonly Date[], now: Date): { streakWeeks: number; trainedThisWeek: boolean } {
  const { start: thisStart, end: thisEnd } = weekBounds(now);
  const weekKeys = new Set(startedAts.map(d => localDayKey(weekBounds(d).start)));
  const trainedThisWeek = startedAts.some(d => d >= thisStart && d < thisEnd);
  let streakWeeks = 0;
  const cursor = new Date(thisStart);
  cursor.setDate(cursor.getDate() - 7);
  while (weekKeys.has(localDayKey(cursor))) {
    streakWeeks++;
    cursor.setDate(cursor.getDate() - 7);
  }
  return { streakWeeks, trainedThisWeek };
}

// --- Texts (counts only: no weights, habit or exercise names; safe for a lock screen) ---

export const WEIGH_MESSAGE = 'Tijd om je gewicht in te vullen';

export function habitsMessage(openCount: number): string {
  return `Nog ${openCount} ${openCount === 1 ? 'habit' : 'habits'} open vandaag`;
}

export function streakMessage(weeks: number): string {
  return `Je reeks van ${weeks} weken loopt gevaar: deze week nog niet getraind`;
}

/** Route + button label a reminder card links to; null = nothing to open (the weigh-in tile is on Home itself). */
export function reminderAction(kind: NewReminderKind): { to: string; label: string } | null {
  switch (kind) {
    case 'habits':
      return { to: '/habits', label: 'Naar habits' };
    case 'weigh':
      return null;
    case 'streak':
      return { to: '/start', label: 'Start training' };
    case 'weekReview':
      return { to: '/week', label: 'Bekijk je week' };
  }
}
