import { describe, expect, it } from 'vitest';
import {
  countOpenHabits,
  dueReminders,
  habitsMessage,
  hasWeightInWeek,
  normalizeReminderSettings,
  streakFacts,
  streakMessage,
  type DueRemindersInput,
} from './reminderTypes';

// 2026-03-02 is a Monday. Days: 2 Mon, 4 Wed, 6 Fri, 8 Sun.
const at = (day: number, h: number, m = 0) => new Date(2026, 2, day, h, m);
const base: DueRemindersInput = {
  now: at(2, 12),
  settings: {},
  lastRemindedOn: {},
  lastTrainedAt: null,
  openHabitsCount: 0,
  weighedThisWeek: false,
  streakWeeks: 0,
  trainedThisWeek: false,
};
const due = (over: Partial<DueRemindersInput>) => dueReminders({ ...base, ...over });

describe('defaults', () => {
  it('everything is off without settings', () => {
    expect(due({ now: at(8, 23), openHabitsCount: 5, streakWeeks: 9 })).toEqual([]);
  });
  it('normalizes bad values to defaults', () => {
    const s = normalizeReminderSettings({ weighReminderDay: 9, weekReviewReminderTime: '25:00', habitsReminderEnabled: 1 as unknown as boolean });
    expect(s.weighReminderDay).toBe(0);
    expect(s.weekReviewReminderTime).toBe('19:00');
    expect(s.weekReviewReminderDay).toBe(6);
    expect(s.habitsReminderEnabled).toBe(false);
  });
});

describe('habits', () => {
  const s = { habitsReminderEnabled: true, habitsReminderTime: '20:00' };
  it('due at the fixed time while habits are open', () => {
    expect(due({ settings: s, now: at(3, 20, 0), openHabitsCount: 2 })).toEqual(['habits']);
    expect(due({ settings: s, now: at(3, 19, 59), openHabitsCount: 2 })).toEqual([]);
  });
  it('not when no habits are scheduled or all are done', () => {
    expect(due({ settings: s, now: at(3, 21), openHabitsCount: 0 })).toEqual([]);
  });
  it('once per day, again the next day', () => {
    expect(due({ settings: s, now: at(3, 21), openHabitsCount: 1, lastRemindedOn: { habits: '2026-03-03' } })).toEqual([]);
    expect(due({ settings: s, now: at(4, 21), openHabitsCount: 1, lastRemindedOn: { habits: '2026-03-03' } })).toEqual(['habits']);
  });
  it('midnight: 00:00 time is due right at the start of the day', () => {
    expect(due({ settings: { ...s, habitsReminderTime: '00:00' }, now: at(3, 0, 0), openHabitsCount: 1 })).toEqual(['habits']);
  });
  it('counts open habits from schedule and logs', () => {
    const habits = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const n = countOpenHabits(habits, new Map([['a', 1]]), h => h.id !== 'c', (_h, v) => (v ?? 0) >= 1);
    expect(n).toBe(1); // a done, c not scheduled
  });
});

describe('weigh', () => {
  const s = { weighReminderEnabled: true, weighReminderDay: 0, weighReminderTime: '08:00' };
  it('due on the chosen day after the time when not weighed this week', () => {
    expect(due({ settings: s, now: at(2, 8, 0) })).toEqual(['weigh']);
    expect(due({ settings: s, now: at(2, 7, 59) })).toEqual([]);
    expect(due({ settings: s, now: at(3, 9) })).toEqual([]); // Tuesday
  });
  it('not when already weighed this week, or reminded today', () => {
    expect(due({ settings: s, now: at(2, 9), weighedThisWeek: true })).toEqual([]);
    expect(due({ settings: s, now: at(2, 9), lastRemindedOn: { weigh: '2026-03-02' } })).toEqual([]);
  });
  it('week border: Sunday entry belongs to the old week, Monday entry to the new', () => {
    expect(hasWeightInWeek(['2026-03-01'], at(2, 9))).toBe(false); // Sunday before
    expect(hasWeightInWeek(['2026-03-02'], at(2, 9))).toBe(true);
    expect(hasWeightInWeek(['2026-03-08'], at(2, 9))).toBe(true); // Sunday of this week
    expect(hasWeightInWeek(['2026-03-09'], at(2, 9))).toBe(false);
  });
});

describe('streak', () => {
  const s = { streakReminderEnabled: true, streakReminderDay: 4, streakReminderTime: '18:00' };
  const now = at(6, 18); // Friday
  it('due with a streak of >= 2 weeks and no training this week', () => {
    expect(due({ settings: s, now, streakWeeks: 2 })).toEqual(['streak']);
  });
  it('not without a streak, with a streak of 1, or when trained this week', () => {
    expect(due({ settings: s, now, streakWeeks: 0 })).toEqual([]);
    expect(due({ settings: s, now, streakWeeks: 1 })).toEqual([]);
    expect(due({ settings: s, now, streakWeeks: 5, trainedThisWeek: true })).toEqual([]);
  });
  it('only on the chosen day, once', () => {
    expect(due({ settings: s, now: at(5, 19), streakWeeks: 5 })).toEqual([]);
    expect(due({ settings: s, now, streakWeeks: 5, lastRemindedOn: { streak: '2026-03-06' } })).toEqual([]);
  });
  it('streakFacts counts weeks before the running one', () => {
    const t = [new Date(2026, 1, 25, 10), new Date(2026, 1, 17, 10), new Date(2026, 1, 10, 10)];
    expect(streakFacts(t, now)).toEqual({ streakWeeks: 3, trainedThisWeek: false });
    expect(streakFacts([...t, at(3, 10)], now)).toEqual({ streakWeeks: 3, trainedThisWeek: true });
  });
  it('a gap breaks the streak; no trainings = 0', () => {
    expect(streakFacts([new Date(2026, 1, 25), new Date(2026, 1, 10)], now).streakWeeks).toBe(1);
    expect(streakFacts([], now)).toEqual({ streakWeeks: 0, trainedThisWeek: false });
  });
  it('Sunday 23:59 and Monday 00:00 are different weeks', () => {
    const sun = new Date(2026, 2, 1, 23, 59);
    expect(streakFacts([sun], at(2, 12)).streakWeeks).toBe(1);
    expect(streakFacts([new Date(2026, 2, 2, 0, 0)], at(2, 12))).toEqual({ streakWeeks: 0, trainedThisWeek: true });
  });
  it('DST: weeks across the March 29 2026 changeover stay whole weeks', () => {
    const nowDst = new Date(2026, 3, 10, 18); // Fri 10 Apr
    const t = [new Date(2026, 3, 1, 10), new Date(2026, 2, 25, 10), new Date(2026, 2, 18, 10)];
    expect(streakFacts(t, nowDst).streakWeeks).toBe(3);
  });
});

describe('weekReview', () => {
  const s = { weekReviewReminderEnabled: true };
  it('defaults to Sunday 19:00 and is always due then', () => {
    expect(due({ settings: s, now: at(8, 19, 0) })).toEqual(['weekReview']);
    expect(due({ settings: s, now: at(8, 18, 59) })).toEqual([]);
    expect(due({ settings: s, now: at(7, 19) })).toEqual([]);
  });
  it('not again once reminded', () => {
    expect(due({ settings: s, now: at(8, 20), lastRemindedOn: { weekReview: '2026-03-08' } })).toEqual([]);
    expect(due({ settings: s, now: at(15, 20), lastRemindedOn: { weekReview: '2026-03-08' } })).toEqual(['weekReview']);
  });
});

describe('training stays as before', () => {
  it('uses shouldRemind and the training store key', () => {
    const settings = { reminderEnabled: true, reminderDays: [0], reminderTime: '18:00' };
    expect(due({ settings, now: at(2, 18) })).toEqual(['training']);
    expect(due({ settings, now: at(2, 18), lastTrainedAt: at(2, 7) })).toEqual([]);
    expect(due({ settings, now: at(2, 18), lastRemindedOn: { training: '2026-03-02' } })).toEqual([]);
  });
  it('kinds are independent and keep a fixed order', () => {
    const settings = { reminderEnabled: true, reminderDays: [6], habitsReminderEnabled: true, weekReviewReminderEnabled: true };
    expect(due({ settings, now: at(8, 20), openHabitsCount: 1 })).toEqual(['training', 'habits', 'weekReview']);
  });
});

describe('texts', () => {
  it('only counts', () => {
    expect(habitsMessage(3)).toBe('Nog 3 habits open vandaag');
    expect(habitsMessage(1)).toBe('Nog 1 habit open vandaag');
    expect(streakMessage(12)).toBe('Je reeks van 12 weken loopt gevaar: deze week nog niet getraind');
  });
});
