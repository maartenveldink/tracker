/**
 * Pure helpers of the push reminder (TODO 4b, docs/plan.web-push.md).
 *
 * The server (PocketBase JSVM) has no IANA time zones, so the device sends a table of
 * its UTC offsets with its subscription: the offset now and every change over the next
 * 400 days, `[[fromEpochMs, minutesAheadOfUtc], ...]`. The server reads it with
 * `offsetAt` in `server/pb_hooks/lib/reminderRules.js`. Refreshed on every app start.
 */

const DAY = 86_400_000;
const MINUTE = 60_000;
export const OFFSET_HORIZON_DAYS = 400;

/** Minutes ahead of UTC on this device at `ms` (CET = 60). */
export function deviceOffsetAt(ms: number): number {
  return -new Date(ms).getTimezoneOffset();
}

/** Offset table from a day before `now` over the horizon; changes found to the minute. */
export function utcOffsetTable(now: number, offsetAt: (ms: number) => number = deviceOffsetAt): [number, number][] {
  const start = now - DAY;
  let prev = offsetAt(start);
  const table: [number, number][] = [[start, prev]];
  let prevMs = start;
  for (let day = 1; day <= OFFSET_HORIZON_DAYS + 1; day++) {
    const ms = start + day * DAY;
    const off = offsetAt(ms);
    if (off !== prev) {
      // Binary search the first minute with the new offset.
      let lo = prevMs;
      let hi = ms;
      while (hi - lo > MINUTE) {
        const mid = lo + Math.floor((hi - lo) / 2 / MINUTE) * MINUTE;
        if (offsetAt(mid) === prev) lo = mid;
        else hi = mid;
      }
      table.push([hi, off]);
      prev = off;
    }
    prevMs = ms;
  }
  return table;
}

/** VAPID public key (base64url) -> bytes for `pushManager.subscribe`. */
export function base64UrlToBytes(text: string): Uint8Array<ArrayBuffer> {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
