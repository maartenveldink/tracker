import { describe, expect, it } from 'vitest';
import {
  REFRESH_BEFORE_MS,
  MIN_REFRESH_INTERVAL_MS,
  classifyAuthError,
  reloginIdentityCheck,
  shouldRefreshToken,
  tokenExpiresAtMs,
  tokenExpiresInMs,
} from './authSession';

const DAY = 86_400_000;

function b64url(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function jwt(payload: Record<string, unknown>): string {
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}.signature`;
}

describe('tokenExpiresAtMs / tokenExpiresInMs', () => {
  const now = Date.UTC(2026, 10, 30, 12);
  it('reads exp (seconds) from a valid token', () => {
    const exp = Math.floor(now / 1000) + 10 * 86_400;
    expect(tokenExpiresAtMs(jwt({ id: 'u1', exp }))).toBe(exp * 1000);
    expect(tokenExpiresInMs(jwt({ id: 'u1', exp }), now)).toBe(exp * 1000 - now);
  });
  it('is negative for an expired token', () => {
    const exp = Math.floor(now / 1000) - 60;
    expect(tokenExpiresInMs(jwt({ exp }), now)).toBeLessThan(0);
  });
  it('returns null for a broken or empty token', () => {
    expect(tokenExpiresAtMs('')).toBeNull();
    expect(tokenExpiresAtMs('not-a-jwt')).toBeNull();
    expect(tokenExpiresAtMs('a.%%%.c')).toBeNull();
    expect(tokenExpiresAtMs(jwt({ id: 'u1' }))).toBeNull();
    expect(tokenExpiresAtMs(jwt({ exp: 'soon' }))).toBeNull();
    expect(tokenExpiresInMs('nope', now)).toBeNull();
  });
});

describe('shouldRefreshToken', () => {
  const now = 1_800_000_000_000;
  it('does not refresh a token with plenty of time left (no network)', () => {
    expect(shouldRefreshToken(now + 10 * DAY, now, null)).toBe(false);
    expect(shouldRefreshToken(now + REFRESH_BEFORE_MS + 1, now, null)).toBe(false);
  });
  it('refreshes a still-valid token that expires within 7 days', () => {
    expect(REFRESH_BEFORE_MS).toBe(7 * DAY);
    expect(shouldRefreshToken(now + 6 * DAY, now, null)).toBe(true);
    expect(shouldRefreshToken(now + 60_000, now, null)).toBe(true);
  });
  it('does not try to extend an expired or unreadable token (that needs a new login)', () => {
    expect(shouldRefreshToken(now - 1, now, null)).toBe(false);
    expect(shouldRefreshToken(now, now, null)).toBe(false);
    expect(shouldRefreshToken(null, now, null)).toBe(false);
  });
  it('waits between proactive refreshes, so a short token duration cannot cause a refresh loop', () => {
    expect(shouldRefreshToken(now + DAY, now, now - 1000)).toBe(false);
    expect(shouldRefreshToken(now + DAY, now, now - MIN_REFRESH_INTERVAL_MS)).toBe(true);
  });
});

describe('classifyAuthError', () => {
  it('network errors are offline', () => {
    expect(classifyAuthError({ status: 0 })).toBe('offline');
    expect(classifyAuthError({ status: 0, isAbort: true })).toBe('offline');
    expect(classifyAuthError({ status: 500, isAbort: true })).toBe('offline');
  });
  it('an answer that rejects the token is an expired session', () => {
    expect(classifyAuthError({ status: 401 })).toBe('session-expired');
    expect(classifyAuthError({ status: 400 })).toBe('session-expired');
    expect(classifyAuthError({ status: 403 })).toBe('session-expired');
    expect(classifyAuthError({ status: 404 })).toBe('session-expired');
  });
  it('server trouble is an error, not an expired session', () => {
    expect(classifyAuthError({ status: 500 })).toBe('error');
    expect(classifyAuthError({ status: 503 })).toBe('error');
    expect(classifyAuthError({ status: 429 })).toBe('error');
    expect(classifyAuthError('weird')).toBe('error');
    expect(classifyAuthError(null)).toBe('error');
  });
});

describe('reloginIdentityCheck', () => {
  it('accepts the same user', () => {
    expect(reloginIdentityCheck('u1', 'u1')).toBe('ok');
  });
  it('refuses another account (would mix local data)', () => {
    expect(reloginIdentityCheck('u1', 'u2')).toBe('other-account');
  });
  it('refuses when there is no stored user to compare with', () => {
    expect(reloginIdentityCheck(undefined, 'u2')).toBe('other-account');
    expect(reloginIdentityCheck('u1', undefined)).toBe('other-account');
  });
});
