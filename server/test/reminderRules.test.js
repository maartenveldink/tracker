// Server mirror of the training reminder rule (src/features/training/lib/reminders.ts)
// plus the time-zone table, subscription input checks and the push endpoint allowlist.
import { describe, expect, it } from 'vitest';
import { loadHookLib } from './loadHookLib.js';

const rules = loadHookLib('reminderRules.js');

// Europe/Amsterdam 2026: CET (+60) until 29 Mar 01:00 UTC, CEST (+120) until 25 Oct 01:00 UTC.
const SUMMER = Date.parse('2026-03-29T01:00:00Z');
const WINTER = Date.parse('2026-10-25T01:00:00Z');
const AMS = [
  [Date.parse('2026-01-01T00:00:00Z'), 60],
  [SUMMER, 120],
  [WINTER, 60],
];

const base = {
  reminderEnabled: true,
  reminderDays: [0, 2, 4], // ma, wo, vr
  reminderTime: '18:00',
  utcOffsets: AMS,
  lastTrainedAt: null,
  lastRemindedOn: '',
};

describe('offsetAt', () => {
  it('picks the entry in force, the first one before the table and the last after it', () => {
    expect(rules.offsetAt(AMS, Date.parse('2026-07-01T12:00:00Z'))).toBe(120);
    expect(rules.offsetAt(AMS, SUMMER - 1)).toBe(60);
    expect(rules.offsetAt(AMS, SUMMER)).toBe(120);
    expect(rules.offsetAt(AMS, Date.parse('2025-06-01T00:00:00Z'))).toBe(60);
    expect(rules.offsetAt(AMS, Date.parse('2030-06-01T00:00:00Z'))).toBe(60);
    expect(rules.offsetAt([], 0)).toBe(0);
    expect(rules.offsetAt(null, 0)).toBe(0);
  });
});

describe('localParts', () => {
  it('gives the local day, weekday (0 = Monday) and minutes, DST included', () => {
    // Monday 30 Nov 2026 17:00 UTC = 18:00 CET.
    expect(rules.localParts(Date.parse('2026-11-30T17:00:00Z'), AMS)).toEqual({ day: '2026-11-30', weekday: 0, minutes: 18 * 60 });
    // Wednesday 1 Jul 2026 16:00 UTC = 18:00 CEST.
    expect(rules.localParts(Date.parse('2026-07-01T16:00:00Z'), AMS)).toEqual({ day: '2026-07-01', weekday: 2, minutes: 18 * 60 });
    // Sunday 23:30 UTC is already Monday 00:30 local.
    expect(rules.localParts(Date.parse('2026-11-29T23:30:00Z'), AMS)).toEqual({ day: '2026-11-30', weekday: 0, minutes: 30 });
  });
});

describe('reminderDue (mirror of shouldRemind)', () => {
  const monday1800 = Date.parse('2026-11-30T17:00:00Z');

  it('is due on a chosen day once the local time has passed', () => {
    expect(rules.reminderDue({ ...base, now: monday1800 })).toEqual({ due: true, day: '2026-11-30' });
    expect(rules.reminderDue({ ...base, now: monday1800 - 60000 }).due).toBe(false); // 17:59
  });

  it('follows summer time: 18:00 local is 16:00 UTC in July', () => {
    const wed = Date.parse('2026-07-01T16:00:00Z');
    expect(rules.reminderDue({ ...base, now: wed }).due).toBe(true);
    expect(rules.reminderDue({ ...base, now: wed - 60000 }).due).toBe(false);
  });

  it('is not due when off, on another weekday, or with no days', () => {
    expect(rules.reminderDue({ ...base, now: monday1800, reminderEnabled: false }).due).toBe(false);
    expect(rules.reminderDue({ ...base, now: monday1800 + 86400000 }).due).toBe(false); // dinsdag
    expect(rules.reminderDue({ ...base, now: monday1800, reminderDays: [] }).due).toBe(false);
  });

  it('uses the client defaults for missing days/time (as normalizeReminderDays/Time)', () => {
    expect(rules.reminderDue({ ...base, now: monday1800, reminderDays: undefined, reminderTime: undefined }).due).toBe(true);
    expect(rules.reminderDue({ ...base, now: monday1800, reminderTime: '25:00' }).due).toBe(true); // falls back to 18:00
    expect(rules.reminderDue({ ...base, now: monday1800, reminderDays: [0, 'x', 9] }).due).toBe(true);
  });

  it('is not due after a training today (local day), but is after one yesterday', () => {
    expect(rules.reminderDue({ ...base, now: monday1800, lastTrainedAt: '2026-11-30T07:00:00.000Z' }).due).toBe(false);
    // 23:30 UTC Sunday = 00:30 Monday local: counts as today.
    expect(rules.reminderDue({ ...base, now: monday1800, lastTrainedAt: '2026-11-29T23:30:00.000Z' }).due).toBe(false);
    expect(rules.reminderDue({ ...base, now: monday1800, lastTrainedAt: '2026-11-29T22:30:00.000Z' }).due).toBe(true);
    expect(rules.reminderDue({ ...base, now: monday1800, lastTrainedAt: 'garbage' }).due).toBe(true);
  });

  it('fires once per local day', () => {
    expect(rules.reminderDue({ ...base, now: monday1800, lastRemindedOn: '2026-11-30' }).due).toBe(false);
    expect(rules.reminderDue({ ...base, now: monday1800, lastRemindedOn: '2026-11-27' }).due).toBe(true);
  });
});

describe('normalizeOffsets', () => {
  it('keeps a sorted, bounded table of [epochMs, minutes]', () => {
    expect(rules.normalizeOffsets([[SUMMER, 120], [0, 60]])).toEqual([[0, 60], [SUMMER, 120]]);
    expect(rules.normalizeOffsets([[0, 60], ['x', 1], [5, 2000], [6, 30.5]])).toEqual([[0, 60]]);
    expect(rules.normalizeOffsets('nope')).toBeNull();
    expect(rules.normalizeOffsets([])).toBeNull();
    expect(rules.normalizeOffsets(Array.from({ length: 60 }, (_, i) => [i, 60]))).toBeNull();
  });
});

describe('isAllowedPushEndpoint', () => {
  it('accepts the browser push services over https', () => {
    for (const url of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://web.push.apple.com/QK0abc',
      'https://wns2-db5p.notify.windows.com/w/?token=abc',
    ]) expect(rules.isAllowedPushEndpoint(url)).toBe(true);
  });
  it('refuses anything else (no server-side requests to arbitrary hosts)', () => {
    for (const url of [
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://localhost/x',
      'https://127.0.0.1/x',
      'https://evilgoogleapis.com/x',
      'https://fcm.googleapis.com.evil.example/x',
      'https://user@fcm.googleapis.com/x',
      'https://storage.googleapis.com/my-bucket/x',
      `https://fcm.googleapis.com/${'a'.repeat(3000)}`,
      42,
    ]) expect(rules.isAllowedPushEndpoint(url)).toBe(false);
  });
});

describe('vapidSubject', () => {
  it('accepts mailto: and https:, else the fallback', () => {
    expect(rules.vapidSubject('mailto:a@example.org', 'https://x.example')).toBe('mailto:a@example.org');
    expect(rules.vapidSubject('https://tracker.example', 'https://x.example')).toBe('https://tracker.example');
    expect(rules.vapidSubject('a@example.org', 'https://x.example')).toBe('https://x.example');
    expect(rules.vapidSubject('', 'https://x.example')).toBe('https://x.example');
  });
});

// --- More kinds (TODO 9): same cases as src/features/training/lib/reminderTypes.test.ts ----
describe('dueKinds', () => {
  // Europe/Amsterdam. Monday 30 Nov 2026; local = UTC + 1.
  // local h:m on a day of the week of Mon 30 Nov 2026: 29-30 = November, 1-6 = December.
  const at = (day, h, m = 0) => Date.UTC(2026, day >= 25 ? 10 : 11, day, h - 1, m);
  const noFacts = { openHabitsCount: 0, weighedThisWeek: false, streakWeeks: 0, trainedThisWeek: false, lastTrainedAt: null };
  let calls;
  const run = (over, facts = {}) => {
    calls = 0;
    return rules.dueKinds({
      now: at(30, 12),
      settings: {},
      utcOffsets: AMS,
      reminded: {},
      getFacts: () => {
        calls++;
        return { ...noFacts, ...facts };
      },
      ...over,
    });
  };

  it('everything is off without settings and costs no queries', () => {
    expect(run({ now: at(29, 23) }, { openHabitsCount: 5, streakWeeks: 9 }).kinds).toEqual([]);
    expect(calls).toBe(0);
  });

  it('normalizes bad values to defaults', () => {
    const s = rules.normalizeKindSettings({ weighReminderDay: 9, weekReviewReminderTime: '25:00', habitsReminderEnabled: 1 });
    expect(s.weighReminderDay).toBe(0);
    expect(s.weekReviewReminderTime).toBe('19:00');
    expect(s.weekReviewReminderDay).toBe(6);
    expect(s.habitsReminderEnabled).toBe(false);
  });

  describe('habits', () => {
    const s = { habitsReminderEnabled: true, habitsReminderTime: '20:00' };
    it('due at the fixed time while habits are open', () => {
      expect(run({ settings: s, now: at(1, 20) }, { openHabitsCount: 2 }).kinds).toEqual(['habits']);
      expect(run({ settings: s, now: at(1, 19, 59) }, { openHabitsCount: 2 }).kinds).toEqual([]);
    });
    it('not when all habits are done / none scheduled', () => {
      expect(run({ settings: s, now: at(1, 21) }, { openHabitsCount: 0 }).kinds).toEqual([]);
    });
    it('once per local day, again the next day', () => {
      expect(run({ settings: s, now: at(1, 21), reminded: { habits: '2026-12-01' } }, { openHabitsCount: 1 }).kinds).toEqual([]);
      expect(run({ settings: s, now: at(2, 21), reminded: { habits: '2026-12-01' } }, { openHabitsCount: 1 }).kinds).toEqual(['habits']);
    });
    it('midnight: 00:00 is due at the start of the day', () => {
      expect(run({ settings: { ...s, habitsReminderTime: '00:00' }, now: at(1, 0, 0) }, { openHabitsCount: 1 }).kinds).toEqual(['habits']);
    });
  });

  describe('weigh', () => {
    const s = { weighReminderEnabled: true }; // Monday 08:00
    it('due on the chosen day once the time passed, not when weighed this week', () => {
      expect(run({ settings: s, now: at(30, 8) }).kinds).toEqual(['weigh']);
      expect(run({ settings: s, now: at(30, 7, 59) }).kinds).toEqual([]);
      expect(run({ settings: s, now: at(30, 9) }, { weighedThisWeek: true }).kinds).toEqual([]);
    });
    it('only on its day', () => {
      expect(run({ settings: s, now: at(1, 8) }).kinds).toEqual([]);
    });
  });

  describe('streak', () => {
    const s = { streakReminderEnabled: true }; // Friday 18:00
    it('due on Friday with a streak of >= 2 weeks and nothing trained this week', () => {
      expect(run({ settings: s, now: at(4, 18) }, { streakWeeks: 2 }).kinds).toEqual(['streak']);
      expect(run({ settings: s, now: at(4, 18) }, { streakWeeks: 1 }).kinds).toEqual([]);
      expect(run({ settings: s, now: at(4, 18) }, { streakWeeks: 5, trainedThisWeek: true }).kinds).toEqual([]);
      expect(run({ settings: s, now: at(3, 18) }, { streakWeeks: 5 }).kinds).toEqual([]);
    });
  });

  describe('weekReview', () => {
    const s = { weekReviewReminderEnabled: true }; // Sunday 19:00
    it('due on the chosen day, always', () => {
      expect(run({ settings: s, now: at(6, 19) }).kinds).toEqual(['weekReview']);
      expect(run({ settings: s, now: at(6, 18, 59) }).kinds).toEqual([]);
      expect(run({ settings: s, now: at(5, 19) }).kinds).toEqual([]);
      expect(run({ settings: s, now: at(6, 20), reminded: { weekReview: '2026-12-06' } }).kinds).toEqual([]);
    });
  });

  describe('training', () => {
    const s = { reminderEnabled: true }; // ma wo vr 18:00
    it('is unchanged: not after a training today, not when already reminded', () => {
      expect(run({ settings: s, now: at(30, 18) }).kinds).toEqual(['training']);
      expect(run({ settings: s, now: at(30, 18) }, { lastTrainedAt: '2026-11-30T07:00:00.000Z' }).kinds).toEqual([]);
      expect(run({ settings: s, now: at(30, 18), reminded: { training: '2026-11-30' } }).kinds).toEqual([]);
    });
  });

  it('several kinds at once come back together, in a fixed order, with the local day', () => {
    // Sunday 6 Dec 20:00: habits (every day) + weekReview.
    const r = run(
      { settings: { habitsReminderEnabled: true, weekReviewReminderEnabled: true }, now: at(6, 20) },
      { openHabitsCount: 1 },
    );
    expect(r.kinds).toEqual(['habits', 'weekReview']);
    expect(r.day).toBe('2026-12-06');
  });
});

describe('habit/week facts', () => {
  it('isScheduledOn mirrors the app schedules', () => {
    expect(rules.isScheduledOn({ kind: 'daily' }, '2026-11-30')).toBe(true);
    expect(rules.isScheduledOn({ kind: 'weekdays', days: [0, 2] }, '2026-11-30')).toBe(true); // Monday
    expect(rules.isScheduledOn({ kind: 'weekdays', days: [0, 2] }, '2026-12-01')).toBe(false);
    expect(rules.isScheduledOn({ kind: 'monthdays', days: [31] }, '2026-11-30')).toBe(false);
    expect(rules.isScheduledOn({ kind: 'monthdays', days: [30] }, '2026-11-30')).toBe(true);
    const iv = { kind: 'interval', everyDays: 3, anchor: '2026-11-27' };
    expect(rules.isScheduledOn(iv, '2026-11-30')).toBe(true);
    expect(rules.isScheduledOn(iv, '2026-11-29')).toBe(false);
    expect(rules.isScheduledOn(iv, '2026-11-24')).toBe(false); // before the anchor
    expect(rules.isScheduledOn(null, '2026-11-30')).toBe(false);
  });

  it('isHabitDone: boolean, count target, amount target / any value', () => {
    expect(rules.isHabitDone({ type: 'boolean' }, 1)).toBe(true);
    expect(rules.isHabitDone({ type: 'boolean' }, 0)).toBe(false);
    expect(rules.isHabitDone({ type: 'boolean' }, undefined)).toBe(false);
    expect(rules.isHabitDone({ type: 'count', target: 3 }, 2)).toBe(false);
    expect(rules.isHabitDone({ type: 'count', target: 3 }, 3)).toBe(true);
    expect(rules.isHabitDone({ type: 'amount', target: 160 }, 150)).toBe(false);
    expect(rules.isHabitDone({ type: 'amount' }, 5)).toBe(true);
  });

  it('countOpenHabits: scheduled and not done, only logs of that day', () => {
    const habits = [
      { id: 'a', type: 'boolean', schedule: { kind: 'daily' } },
      { id: 'b', type: 'boolean', schedule: { kind: 'daily' } },
      { id: 'c', type: 'boolean', schedule: { kind: 'weekdays', days: [3] } },
    ];
    const logs = [
      { habitId: 'a', date: '2026-11-30', value: 1 },
      { habitId: 'b', date: '2026-11-29', value: 1 }, // yesterday: does not count
    ];
    expect(rules.countOpenHabits(habits, logs, '2026-11-30')).toBe(1);
    expect(rules.countOpenHabits(habits, [{ habitId: 'b', date: '2026-11-30', value: 1 }, logs[0]], '2026-11-30')).toBe(0);
  });

  it('weekRange / hasWeightInWeek use Monday-Sunday weeks', () => {
    expect(rules.weekRange('2026-12-06')).toEqual({ start: '2026-11-30', end: '2026-12-07' }); // Sunday
    expect(rules.weekRange('2026-11-30')).toEqual({ start: '2026-11-30', end: '2026-12-07' });
    expect(rules.hasWeightInWeek(['2026-11-29'], '2026-12-02')).toBe(false); // last Sunday
    expect(rules.hasWeightInWeek(['2026-11-30'], '2026-12-02')).toBe(true);
    expect(rules.hasWeightInWeek(['2026-12-07'], '2026-12-02')).toBe(false);
    expect(rules.hasWeightInWeek([], '2026-12-02')).toBe(false);
  });

  it('streakFacts counts weeks back from the week before the running one', () => {
    const day = '2026-12-04'; // Friday
    const iso = (d) => `${d}T10:00:00.000Z`;
    const w = (list) => rules.streakFacts(list.map(iso), day, AMS);
    expect(w([])).toEqual({ streakWeeks: 0, trainedThisWeek: false });
    expect(w(['2026-11-25', '2026-11-18'])).toEqual({ streakWeeks: 2, trainedThisWeek: false });
    expect(w(['2026-11-25', '2026-11-18', '2026-12-02'])).toEqual({ streakWeeks: 2, trainedThisWeek: true });
    expect(w(['2026-11-25', '2026-11-04'])).toEqual({ streakWeeks: 1, trainedThisWeek: false }); // gap
    // Sunday 23:30 UTC = Monday 00:30 local: belongs to the NEXT week (local time).
    expect(rules.streakFacts(['2026-11-29T23:30:00.000Z'], day, AMS)).toEqual({ streakWeeks: 0, trainedThisWeek: true });
    expect(rules.streakFacts(['garbage', 42], day, AMS)).toEqual({ streakWeeks: 0, trainedThisWeek: false });
  });
});
