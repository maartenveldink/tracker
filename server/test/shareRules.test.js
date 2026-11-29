// Pure server rules for `shared_workouts` (SHARE-S1): create validation, the active-link
// limit, the daily cleanup cut-off and the workout-delete cascade trigger.
// Contract: docs/shared-workout-format.md, sections 3.4-3.6.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadHookLib } from './loadHookLib.js';

const rules = loadHookLib('shareRules.js');

const fixture = name => JSON.parse(readFileSync(new URL(`../../docs/${name}`, import.meta.url), 'utf8'));

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-11-29T12:00:00.000Z');
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv'; // 22 chars
const USER = 'u1234567890abcd';
const WORKOUT = 'w1234567890abcd';

/** PocketBase stores dates as `YYYY-MM-DD HH:MM:SS.sssZ`. */
const pbDate = ms => new Date(ms).toISOString().replace('T', ' ');

function validInput(over = {}) {
  const payload = fixture('shared-workout.minimal.json');
  return {
    authId: USER,
    owner: USER,
    token: TOKEN,
    workoutId: WORKOUT,
    title: payload.title,
    payloadRaw: JSON.stringify(payload),
    expiresAt: pbDate(NOW + 7 * DAY),
    now: NOW,
    activeCount: 0,
    workout: { user: USER, deleted: false },
    ...over,
  };
}

describe('isValidToken', () => {
  it('accepts 22..64 URL-safe characters', () => {
    expect(rules.isValidToken(TOKEN)).toBe(true);
    expect(rules.isValidToken('a'.repeat(64))).toBe(true);
    expect(rules.isValidToken('Ab_-'.repeat(6))).toBe(true);
  });
  it('rejects too short, too long, other characters and non-strings', () => {
    expect(rules.isValidToken('a'.repeat(21))).toBe(false);
    expect(rules.isValidToken('a'.repeat(65))).toBe(false);
    expect(rules.isValidToken(TOKEN.slice(0, 21) + '=')).toBe(false);
    expect(rules.isValidToken(TOKEN.slice(0, 21) + '/')).toBe(false);
    expect(rules.isValidToken(TOKEN.slice(0, 21) + ' ')).toBe(false);
    expect(rules.isValidToken('')).toBe(false);
    expect(rules.isValidToken(undefined)).toBe(false);
    expect(rules.isValidToken(12345678901234567890123)).toBe(false);
  });
});

describe('parseInstant', () => {
  it('reads PocketBase and ISO dates', () => {
    expect(rules.parseInstant('2026-11-29 12:00:00.000Z')).toBe(NOW);
    expect(rules.parseInstant('2026-11-29T12:00:00.000Z')).toBe(NOW);
  });
  it('returns null for empty or garbage', () => {
    expect(rules.parseInstant('')).toBeNull();
    expect(rules.parseInstant('morgen')).toBeNull();
    expect(rules.parseInstant(null)).toBeNull();
  });
});

describe('expiresAtError', () => {
  const SLACK = 5 * 60 * 1000; // clock skew/latency tolerance on both ends
  it('accepts now + 1 hour and now + 90 days, with 5 minutes of clock slack', () => {
    expect(rules.expiresAtError(pbDate(NOW + HOUR), NOW)).toBeNull();
    expect(rules.expiresAtError(pbDate(NOW + 90 * DAY), NOW)).toBeNull();
    expect(rules.expiresAtError(pbDate(NOW + 7 * DAY), NOW)).toBeNull();
    expect(rules.expiresAtError(pbDate(NOW + HOUR - SLACK), NOW)).toBeNull();
    expect(rules.expiresAtError(pbDate(NOW + 90 * DAY + SLACK), NOW)).toBeNull();
  });
  it('rejects just under 1 hour and just over 90 days (beyond the slack)', () => {
    expect(rules.expiresAtError(pbDate(NOW + HOUR - SLACK - 1000), NOW)).toMatch(/1 uur/);
    expect(rules.expiresAtError(pbDate(NOW + 90 * DAY + SLACK + 1000), NOW)).toMatch(/90 dagen/);
  });
  it('rejects the past and a missing/invalid date', () => {
    expect(rules.expiresAtError(pbDate(NOW - DAY), NOW)).not.toBeNull();
    expect(rules.expiresAtError('', NOW)).not.toBeNull();
    expect(rules.expiresAtError('nooit', NOW)).not.toBeNull();
  });
});

describe('utf8ByteLength', () => {
  it('counts UTF-8 bytes, not UTF-16 units', () => {
    expect(rules.utf8ByteLength('abc')).toBe(3);
    expect(rules.utf8ByteLength('é')).toBe(2);
    expect(rules.utf8ByteLength('…')).toBe(3);
    expect(rules.utf8ByteLength('💪')).toBe(4);
    const sample = 'a é … 💪 ' + 'x'.repeat(100);
    expect(rules.utf8ByteLength(sample)).toBe(Buffer.byteLength(sample, 'utf8'));
  });
});

describe('payloadError', () => {
  it('accepts both fixtures', () => {
    expect(rules.payloadError(JSON.stringify(fixture('shared-workout.minimal.json')))).toBeNull();
    expect(rules.payloadError(JSON.stringify(fixture('shared-workout.example.json')))).toBeNull();
  });
  it('accepts exactly 65 536 bytes and rejects one byte more', () => {
    const base = fixture('shared-workout.minimal.json');
    const pad = n => JSON.stringify({ ...base, pad: 'x'.repeat(n) });
    const len0 = pad(0).length;
    expect(rules.utf8ByteLength(pad(65536 - len0))).toBe(65536);
    expect(rules.payloadError(pad(65536 - len0))).toBeNull();
    expect(rules.payloadError(pad(65537 - len0))).toMatch(/64 KiB/);
  });
  it('counts multi-byte characters for the size limit', () => {
    const base = fixture('shared-workout.minimal.json');
    const len0 = JSON.stringify({ ...base, pad: '' }).length;
    // 1 char of 3 bytes = 3 bytes; 2 bytes over the limit when measured in bytes.
    const raw = JSON.stringify({ ...base, pad: '…' + 'x'.repeat(65536 - len0 - 1) });
    expect(rules.payloadError(raw)).toMatch(/64 KiB/);
  });
  it('rejects invalid JSON, non-objects and a wrong version', () => {
    expect(rules.payloadError('')).not.toBeNull();
    expect(rules.payloadError('{')).not.toBeNull();
    expect(rules.payloadError('null')).not.toBeNull();
    expect(rules.payloadError('[]')).not.toBeNull();
    expect(rules.payloadError('"x"')).not.toBeNull();
    const p = fixture('shared-workout.minimal.json');
    expect(rules.payloadError(JSON.stringify({ ...p, v: 2 }))).toMatch(/versie/);
    expect(rules.payloadError(JSON.stringify({ ...p, v: '1' }))).toMatch(/versie/);
  });
  it('rejects a missing or wrongly typed title/date/totals/exercises', () => {
    const p = fixture('shared-workout.minimal.json');
    for (const key of ['title', 'date', 'totals', 'exercises']) {
      const copy = { ...p };
      delete copy[key];
      expect(rules.payloadError(JSON.stringify(copy)), key).not.toBeNull();
    }
    expect(rules.payloadError(JSON.stringify({ ...p, title: 5 }))).not.toBeNull();
    expect(rules.payloadError(JSON.stringify({ ...p, title: '' }))).not.toBeNull();
    expect(rules.payloadError(JSON.stringify({ ...p, title: 'x'.repeat(81) }))).not.toBeNull();
    expect(rules.payloadError(JSON.stringify({ ...p, title: 'x'.repeat(80) }))).toBeNull();
    // Code points like PocketBase's text max: 80 emoji (160 UTF-16 units) is fine, 81 is not.
    expect(rules.payloadError(JSON.stringify({ ...p, title: '💪'.repeat(80) }))).toBeNull();
    expect(rules.payloadError(JSON.stringify({ ...p, title: '💪'.repeat(81) }))).not.toBeNull();
    expect(rules.payloadError(JSON.stringify({ ...p, date: 20261127 }))).not.toBeNull();
    expect(rules.payloadError(JSON.stringify({ ...p, totals: [] }))).not.toBeNull();
    expect(rules.payloadError(JSON.stringify({ ...p, totals: null }))).not.toBeNull();
    expect(rules.payloadError(JSON.stringify({ ...p, exercises: {} }))).not.toBeNull();
  });
  it('ignores unknown keys (the client is strict, the server is not)', () => {
    const p = fixture('shared-workout.minimal.json');
    expect(rules.payloadError(JSON.stringify({ ...p, extra: true }))).toBeNull();
  });
});

describe('activeLimitError', () => {
  it('allows up to 49 existing active links, refuses the 51st', () => {
    expect(rules.ACTIVE_LINK_LIMIT).toBe(50);
    expect(rules.activeLimitError(0)).toBeNull();
    expect(rules.activeLimitError(49)).toBeNull();
    expect(rules.activeLimitError(50)).toBe('Maximaal 50 actieve links');
    expect(rules.activeLimitError(51)).toBe('Maximaal 50 actieve links');
  });
});

describe('createError', () => {
  it('accepts a valid request', () => {
    expect(rules.createError(validInput())).toBeNull();
  });
  it('refuses another owner than the signed-in user', () => {
    expect(rules.createError(validInput({ owner: 'someoneelse1234' }))).toMatch(/eigenaar/);
    expect(rules.createError(validInput({ owner: '' }))).toMatch(/eigenaar/);
    expect(rules.createError(validInput({ authId: '' }))).not.toBeNull();
  });
  it('refuses a bad token, workout id or title', () => {
    expect(rules.createError(validInput({ token: 'kort' }))).toMatch(/token/i);
    expect(rules.createError(validInput({ workoutId: 'ABC' }))).toMatch(/training/i);
    expect(rules.createError(validInput({ title: '' }))).toMatch(/titel/i);
    expect(rules.createError(validInput({ title: 'x'.repeat(81) }))).toMatch(/titel/i);
    expect(rules.createError(validInput({ title: '💪'.repeat(50) }))).toBeNull();
  });
  it('refuses a workout that is missing, deleted or of another user', () => {
    expect(rules.createError(validInput({ workout: null }))).toMatch(/training/i);
    expect(rules.createError(validInput({ workout: { user: USER, deleted: true } }))).toMatch(/training/i);
    expect(rules.createError(validInput({ workout: { user: 'other1234567890', deleted: false } }))).toMatch(
      /training/i,
    );
  });
  it('gives the same message for a foreign and a missing workout (no existence oracle)', () => {
    const foreign = rules.createError(validInput({ workout: { user: 'other1234567890', deleted: false } }));
    expect(foreign).toBe(rules.createError(validInput({ workout: null })));
  });
  it('refuses a bad expiresAt, payload or a full quota', () => {
    expect(rules.createError(validInput({ expiresAt: pbDate(NOW + 30 * 60 * 1000) }))).toMatch(/1 uur/);
    expect(rules.createError(validInput({ payloadRaw: '{}' }))).not.toBeNull();
    expect(rules.createError(validInput({ activeCount: 50 }))).toBe('Maximaal 50 actieve links');
  });
});

describe('cleanup', () => {
  it('cut-off is one day before now, in PocketBase date format', () => {
    expect(rules.cleanupCutoff(NOW)).toBe('2026-11-28 12:00:00.000Z');
  });
  it('removes only links expired for more than a day (string compare, as in the SQL filter)', () => {
    const removable = expiresAt => expiresAt < rules.cleanupCutoff(NOW);
    expect(removable(pbDate(NOW - DAY - 1000))).toBe(true);
    expect(removable(pbDate(NOW - 30 * DAY))).toBe(true);
    // Still shows the 410 page.
    expect(removable(pbDate(NOW - DAY))).toBe(false);
    expect(removable(pbDate(NOW - HOUR))).toBe(false);
    // Still active.
    expect(removable(pbDate(NOW + DAY))).toBe(false);
  });
});

describe('shouldCascadeOnUpdate', () => {
  it('cascades when the workout is (or stays) a tombstone', () => {
    expect(rules.shouldCascadeOnUpdate(true)).toBe(true);
  });
  it('does not cascade for a normal edit', () => {
    expect(rules.shouldCascadeOnUpdate(false)).toBe(false);
    expect(rules.shouldCascadeOnUpdate(undefined)).toBe(false);
    expect(rules.shouldCascadeOnUpdate(null)).toBe(false);
    expect(rules.shouldCascadeOnUpdate('true')).toBe(false);
  });
});

describe('cascadeQuery', () => {
  it('matches the workout id AND the owner', () => {
    const q = rules.cascadeQuery(WORKOUT, USER);
    expect(q.params).toEqual({ workoutId: WORKOUT, owner: USER });
    expect(q.filter).toContain('workoutId = {:workoutId}');
    expect(q.filter).toContain('owner = {:owner}');
    expect(q.filter).toContain('&&');
  });
  it('gives no query without a valid id or owner (never a match-all)', () => {
    expect(rules.cascadeQuery('', USER)).toBeNull();
    expect(rules.cascadeQuery('x', USER)).toBeNull();
    expect(rules.cascadeQuery(WORKOUT, '')).toBeNull();
    expect(rules.cascadeQuery(WORKOUT, undefined)).toBeNull();
  });
});
