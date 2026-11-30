/**
 * Training reminder rule. Pure: no `Date.now()`, no storage, so a server-side
 * mirror (item 4b, Web Push) can reuse it. All day logic uses the *local*
 * calendar of the `Date`s passed in (device time zone), never 24h arithmetic,
 * so midnight and DST changeovers behave.
 *
 * Weekday convention: 0 = Monday … 6 = Sunday (as in `lib/dateUtils.ts`).
 */

export const DEFAULT_REMINDER_DAYS: number[] = [0, 2, 4];
export const DEFAULT_REMINDER_TIME = '18:00';

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function normalizeReminderTime(value: unknown): string {
  return typeof value === 'string' && TIME_RE.test(value) ? value : DEFAULT_REMINDER_TIME;
}

/** Unique, sorted integers 0-6. `undefined` (never set) = defaults; an empty list stays empty. */
export function normalizeReminderDays(value: unknown): number[] {
  if (!Array.isArray(value)) return [...DEFAULT_REMINDER_DAYS];
  const days = value.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6);
  return [...new Set(days)].sort((a, b) => a - b);
}

function sameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  );
}

export interface ReminderInput {
  now: Date;
  reminderDays: number[];
  /** Local time of day, `HH:MM`. */
  reminderTime: string;
  /** Start of the most recent completed training (any schema), or null. */
  lastTrainedAt: Date | null;
  /** Habits scheduled today and not yet done. Does not decide by itself (a reminder is only for days without a training), it is part of the message. */
  openHabitsCount: number;
  alreadyRemindedToday: boolean;
}

/** Whether the reminder is due right now: chosen weekday, time passed, not trained today, not reminded today. */
export function shouldRemind(input: ReminderInput): boolean {
  const { now, reminderDays, reminderTime, lastTrainedAt, alreadyRemindedToday } = input;
  if (alreadyRemindedToday) return false;
  const m = TIME_RE.exec(reminderTime);
  if (!m) return false;
  const weekday = (now.getDay() + 6) % 7;
  if (!reminderDays.includes(weekday)) return false;
  if (now.getHours() * 60 + now.getMinutes() < Number(m[1]) * 60 + Number(m[2])) return false;
  if (lastTrainedAt && sameLocalDay(lastTrainedAt, now)) return false;
  return true;
}

/** Notification / card text, e.g. "Vandaag: Push aan de beurt · 2 habits open". */
export function reminderMessage(title: string | null, openHabitsCount: number): string {
  const parts: string[] = [];
  parts.push(title ? `Vandaag: ${title} aan de beurt` : 'Vandaag: tijd om te trainen');
  if (openHabitsCount > 0) {
    parts.push(`${openHabitsCount} ${openHabitsCount === 1 ? 'habit' : 'habits'} open`);
  }
  return parts.join(' · ');
}
