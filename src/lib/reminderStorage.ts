import { toISODate } from './dateUtils';

/**
 * Device-local "last reminded" day for the training reminder. Deliberately NOT
 * in `AppSettings`/Dexie (that row is exported and synced): a reminder shown
 * on this device says nothing about another one. `clearReminderState()` is
 * called from `clearAllData()`.
 */
export const REMINDER_LAST_STORAGE = 'tracker.reminder.lastRemindedOn';

/** Local YYYY-MM-DD of the last reminder, or null. */
export function getLastRemindedOn(): string | null {
  try {
    return localStorage.getItem(REMINDER_LAST_STORAGE);
  } catch {
    return null;
  }
}

export function markRemindedToday(now: Date = new Date()): void {
  try {
    localStorage.setItem(REMINDER_LAST_STORAGE, toISODate(now));
  } catch {
    // storage unavailable: the reminder may come back on reload
  }
}

export function wasRemindedToday(now: Date = new Date()): boolean {
  return getLastRemindedOn() === toISODate(now);
}

export function clearReminderState(): void {
  try {
    localStorage.removeItem(REMINDER_LAST_STORAGE);
  } catch {
    // nothing stored
  }
}
