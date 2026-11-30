import { describe, expect, it } from 'vitest';
import { base64UrlToBytes, bytesToBase64Url, utcOffsetTable } from './pushReminder';

const DAY = 86_400_000;
// Europe/Amsterdam-like: +60, +120 from 29 Mar 2026 01:00 UTC, +60 from 25 Oct 2026 01:00 UTC.
const SUMMER = Date.parse('2026-03-29T01:00:00Z');
const WINTER = Date.parse('2026-10-25T01:00:00Z');
const SUMMER27 = Date.parse('2027-03-28T01:00:00Z');
const ams = (ms: number) => (ms >= SUMMER && ms < WINTER) || ms >= SUMMER27 ? 120 : 60;

describe('utcOffsetTable', () => {
  it('lists the offset now and every change over the horizon, to the minute', () => {
    const now = Date.parse('2026-01-15T12:00:00Z');
    expect(utcOffsetTable(now, ams)).toEqual([
      [now - DAY, 60],
      [SUMMER, 120],
      [WINTER, 60],
    ]);
  });

  it('reaches into next year (400 days)', () => {
    const now = Date.parse('2026-11-30T12:00:00Z');
    expect(utcOffsetTable(now, ams)).toEqual([[now - DAY, 60], [SUMMER27, 120]]);
  });

  it('is a single entry without DST', () => {
    const now = Date.parse('2026-06-01T00:00:00Z');
    expect(utcOffsetTable(now, () => 330)).toEqual([[now - DAY, 330]]);
  });
});

describe('base64url', () => {
  it('round-trips bytes', () => {
    const bytes = new Uint8Array([4, 255, 0, 62, 63, 128]);
    const text = bytesToBase64Url(bytes);
    expect(text).not.toMatch(/[+/=]/);
    expect(Array.from(base64UrlToBytes(text))).toEqual(Array.from(bytes));
  });
});
