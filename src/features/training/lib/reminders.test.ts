import { describe, expect, it } from 'vitest';
import { DEFAULT_REMINDER_DAYS, DEFAULT_REMINDER_TIME, normalizeReminderDays, normalizeReminderTime, shouldRemind } from './reminders';

// 2026-03-02 is a Monday (weekday 0 in our Mon=0 convention).
const base = {
  reminderDays: [0, 2, 4],
  reminderTime: '18:00',
  lastTrainedAt: null as Date | null,
  openHabitsCount: 0,
  alreadyRemindedToday: false,
};
const at = (h: number, m = 0, day = 2) => new Date(2026, 2, day, h, m);

describe('shouldRemind', () => {
  it('reminds on a chosen day once the time has passed', () => {
    expect(shouldRemind({ ...base, now: at(18, 0) })).toBe(true);
    expect(shouldRemind({ ...base, now: at(21, 30) })).toBe(true);
  });
  it('waits until the chosen time', () => {
    expect(shouldRemind({ ...base, now: at(17, 59) })).toBe(false);
  });
  it('does not remind on other weekdays', () => {
    expect(shouldRemind({ ...base, now: at(19, 0, 3) })).toBe(false); // Tuesday
    expect(shouldRemind({ ...base, now: at(19, 0, 8) })).toBe(false); // Sunday
  });
  it('does not remind when there are no days', () => {
    expect(shouldRemind({ ...base, reminderDays: [], now: at(19) })).toBe(false);
  });
  it('does not remind when already trained today', () => {
    expect(shouldRemind({ ...base, now: at(19), lastTrainedAt: at(7, 15) })).toBe(false);
    expect(shouldRemind({ ...base, now: at(19), lastTrainedAt: at(7, 15), openHabitsCount: 3 })).toBe(false);
  });
  it('a training on an earlier day does not suppress it, also around midnight', () => {
    expect(shouldRemind({ ...base, now: at(19), lastTrainedAt: at(19, 0, 1) })).toBe(true);
    // 23:59 yesterday vs 00:01 today are different calendar days
    expect(
      shouldRemind({ ...base, reminderTime: '00:00', now: at(0, 1), lastTrainedAt: at(23, 59, 1) }),
    ).toBe(true);
  });
  it('does not remind twice a day', () => {
    expect(shouldRemind({ ...base, now: at(19), alreadyRemindedToday: true })).toBe(false);
  });
  it('is safe on the DST changeover day (clocks forward, Europe/Amsterdam 2026-03-29)', () => {
    // Local constructors: valid in any TZ, in DST zones 02:30 does not exist and rolls forward.
    const sunday = (h: number, m = 0) => new Date(2026, 2, 29, h, m);
    const days = [6];
    expect(shouldRemind({ ...base, reminderDays: days, reminderTime: '03:30', now: sunday(3, 31) })).toBe(true);
    expect(shouldRemind({ ...base, reminderDays: days, reminderTime: '03:30', now: sunday(1, 0) })).toBe(false);
    expect(shouldRemind({ ...base, reminderDays: days, reminderTime: '23:00', now: sunday(23, 30), lastTrainedAt: sunday(0, 10) })).toBe(false);
  });
  it('rejects a malformed time', () => {
    expect(shouldRemind({ ...base, reminderTime: '25:00', now: at(23) })).toBe(false);
    expect(shouldRemind({ ...base, reminderTime: 'abc', now: at(23) })).toBe(false);
  });
});

describe('normalizers', () => {
  it('falls back to defaults and cleans input', () => {
    expect(normalizeReminderTime(undefined)).toBe(DEFAULT_REMINDER_TIME);
    expect(normalizeReminderTime('7:05')).toBe(DEFAULT_REMINDER_TIME);
    expect(normalizeReminderTime('07:05')).toBe('07:05');
    expect(normalizeReminderDays(undefined)).toEqual(DEFAULT_REMINDER_DAYS);
    expect(normalizeReminderDays([4, 0, 0, 9, 2.5, -1])).toEqual([0, 4]);
    expect(normalizeReminderDays([])).toEqual([]);
  });
});
