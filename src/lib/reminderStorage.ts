import { toISODate } from './dateUtils';
import { NEW_REMINDER_KINDS, PUSH_SW_SHOWN_DB, type NewReminderKind, type ReminderKind } from '../features/training/lib/reminderTypes';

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

/**
 * Set while this device has a push subscription the server accepted (TODO 4b). The
 * in-app reminder then shows only its card, the push is the one notification.
 */
export const REMINDER_PUSH_STORAGE = 'tracker.reminder.push';

export function isPushReminderOn(): boolean {
  try {
    return localStorage.getItem(REMINDER_PUSH_STORAGE) === '1';
  } catch {
    return false;
  }
}

export function setPushReminderOn(on: boolean): void {
  try {
    if (on) localStorage.setItem(REMINDER_PUSH_STORAGE, '1');
    else localStorage.removeItem(REMINDER_PUSH_STORAGE);
  } catch {
    // storage unavailable
  }
}

/** Last reminded local day per new kind (TODO 8); `training` keeps `REMINDER_LAST_STORAGE`. */
const kindKey = (kind: Exclude<ReminderKind, 'training'>) => `tracker.reminder.${kind}.lastRemindedOn`;

/** `lastRemindedOn` for `dueReminders`: the stored local day per kind. */
export function getLastRemindedByKind(): Partial<Record<ReminderKind, string | null>> {
  const out: Partial<Record<ReminderKind, string | null>> = { training: getLastRemindedOn() };
  for (const k of NEW_REMINDER_KINDS) {
    try {
      out[k] = localStorage.getItem(kindKey(k));
    } catch {
      out[k] = null;
    }
  }
  return out;
}

/** New kinds whose reminder card was already shown on this device today (sent with the push subscription, TODO 9). */
export function kindsRemindedToday(now: Date = new Date()): NewReminderKind[] {
  const today = toISODate(now);
  const last = getLastRemindedByKind();
  return NEW_REMINDER_KINDS.filter(k => last[k] === today);
}

export function markKindReminded(kind: NewReminderKind, now: Date = new Date()): void {
  try {
    localStorage.setItem(kindKey(kind), toISODate(now));
  } catch {
    // storage unavailable: the reminder may come back on reload
  }
}

export function clearReminderState(): void {
  try {
    for (const k of NEW_REMINDER_KINDS) localStorage.removeItem(kindKey(k));
    localStorage.removeItem(REMINDER_LAST_STORAGE);
    localStorage.removeItem(REMINDER_PUSH_STORAGE);
  } catch {
    // nothing stored
  }
  // The push service worker's own "named today" days per kind (TODO 10, `src/sw/pushSw.ts`).
  try {
    if (typeof indexedDB !== 'undefined') indexedDB.deleteDatabase(PUSH_SW_SHOWN_DB);
  } catch {
    // not available: only day keys, harmless
  }
}
