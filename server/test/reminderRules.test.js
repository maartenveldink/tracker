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
