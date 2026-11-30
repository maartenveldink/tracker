import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SHARE_DAYS,
  MAX_SHARE_DAYS,
  SHARE_DAY_OPTIONS,
  ShareLinkError,
  expiresAtFor,
  formatExpiryDate,
  generateShareToken,
  parsePbDate,
  shareLinkErrorMessage,
  shareLinkUrl,
  toShareLinks,
} from './shareLink';

describe('generateShareToken', () => {
  it('makes 22 URL-safe characters from 16 random bytes', () => {
    let asked = 0;
    const token = generateShareToken(bytes => {
      asked = bytes.length;
      bytes.fill(0xff);
      return bytes;
    });
    expect(asked).toBe(16);
    expect(token).toBe('_____________________w');
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('encodes base64url without padding', () => {
    const token = generateShareToken(bytes => {
      bytes.set([0xfb, 0xef, 0xbe, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
      return bytes;
    });
    expect(token.startsWith('----')).toBe(true);
    expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('uses crypto.getRandomValues by default and differs every time', () => {
    const a = generateShareToken();
    const b = generateShareToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(a).not.toBe(b);
  });
});

describe('shareLinkUrl', () => {
  it('puts the token under /s/ on the origin', () => {
    expect(shareLinkUrl('abc_DEF-123', 'https://tracker.app.maartenveldink.nl')).toBe(
      'https://tracker.app.maartenveldink.nl/s/abc_DEF-123',
    );
    expect(shareLinkUrl('x', 'http://localhost:5173/')).toBe('http://localhost:5173/s/x');
  });
});

describe('expiresAtFor', () => {
  const now = new Date('2026-11-29T10:00:00Z');
  it('adds whole days to now', () => {
    expect(expiresAtFor(7, now).toISOString()).toBe('2026-12-06T10:00:00.000Z');
    expect(expiresAtFor(1, now).toISOString()).toBe('2026-11-30T10:00:00.000Z');
    expect(expiresAtFor(MAX_SHARE_DAYS, now).getTime() - now.getTime()).toBe(90 * 86_400_000);
  });
  it('refuses days outside 1..90 or not whole', () => {
    for (const d of [0, -1, 91, 2.5, Number.NaN]) expect(() => expiresAtFor(d, now)).toThrow(ShareLinkError);
  });
  it('defaults to 7 days among the offered options', () => {
    expect(DEFAULT_SHARE_DAYS).toBe(7);
    expect(SHARE_DAY_OPTIONS).toEqual([1, 3, 7, 14, 30]);
  });
});

describe('formatExpiryDate', () => {
  it('shows a short Dutch weekday and month, the year only when it differs', () => {
    const now = new Date(2026, 10, 29);
    expect(formatExpiryDate(new Date(2026, 11, 5, 12), now)).toBe('za 5 dec');
    expect(formatExpiryDate(new Date(2027, 0, 4, 12), now)).toBe('ma 4 jan 2027');
    expect(formatExpiryDate(new Date(2026, 2, 1, 12), now)).toBe('zo 1 mrt');
  });
});

describe('parsePbDate / toShareLinks', () => {
  it('reads PocketBase dates with a space', () => {
    expect(parsePbDate('2026-12-06 10:00:00.000Z').toISOString()).toBe('2026-12-06T10:00:00.000Z');
    expect(parsePbDate('2026-12-06T10:00:00.000Z').toISOString()).toBe('2026-12-06T10:00:00.000Z');
  });

  it('keeps active links, newest first, with their url', () => {
    const now = new Date('2026-11-29T10:00:00Z');
    const links = toShareLinks(
      [
        { id: 'r1', token: 'old', expiresAt: '2026-11-29 09:59:59.000Z', created: '2026-11-20 10:00:00.000Z' },
        { id: 'r2', token: 'a', expiresAt: '2026-12-06 10:00:00.000Z', created: '2026-11-28 10:00:00.000Z' },
        { id: 'r3', token: 'b', expiresAt: '2026-12-01 10:00:00.000Z', created: '2026-11-29 09:00:00.000Z' },
        { id: 'r4', expiresAt: 'kapot' },
      ],
      now,
      'https://t.nl',
    );
    expect(links.map(l => [l.id, l.url])).toEqual([
      ['r3', 'https://t.nl/s/b'],
      ['r2', 'https://t.nl/s/a'],
    ]);
  });
});

describe('shareLinkErrorMessage', () => {
  it('explains offline, logged out, the limit and invalid input in Dutch', () => {
    expect(shareLinkErrorMessage({ status: 0 }, true)).toMatch(/offline/i);
    expect(shareLinkErrorMessage(new Error('x'), false)).toMatch(/offline/i);
    expect(shareLinkErrorMessage({ status: 0, isAbort: true }, true)).toMatch(/offline/i);
    expect(shareLinkErrorMessage({ status: 401 }, true)).toMatch(/sessie is verlopen/i);
    expect(shareLinkErrorMessage({ status: 403 }, true)).toMatch(/sessie is verlopen/i);
    expect(
      shareLinkErrorMessage({ status: 400, response: { message: 'Maximaal 50 actieve links' } }, true),
    ).toMatch(/50 actieve links/);
    expect(shareLinkErrorMessage({ status: 400, message: 'Maximaal 50 actieve links.' }, true)).toMatch(/Trek/);
    expect(shareLinkErrorMessage({ status: 400, response: { message: 'Failed to create record.' } }, true)).toMatch(
      /geweigerd/,
    );
    expect(
      shareLinkErrorMessage({ status: 400, response: { message: 'x', data: { owner: { message: 'Maximaal 50 actieve links' } } } }, true),
    ).toMatch(/50 actieve links/);
    expect(shareLinkErrorMessage({ status: 404 }, true)).toMatch(/niet beschikbaar/);
    expect(shareLinkErrorMessage({ status: 500 }, true)).toMatch(/mislukt/);
    expect(shareLinkErrorMessage(new ShareLinkError('Eigen melding.'), true)).toBe('Eigen melding.');
  });
});

describe('isSessionExpiredShareError', () => {
  it('is true for a 401/403 or an expired-session ShareLinkError', async () => {
    const { isSessionExpiredShareError, ShareLinkError: E } = await import('./shareLink');
    expect(isSessionExpiredShareError({ status: 401 })).toBe(true);
    expect(isSessionExpiredShareError({ status: 403 })).toBe(true);
    expect(isSessionExpiredShareError(new E('x', 'session-expired'))).toBe(true);
    expect(isSessionExpiredShareError(new E('x'))).toBe(false);
    expect(isSessionExpiredShareError({ status: 0 })).toBe(false);
    expect(isSessionExpiredShareError({ status: 400 })).toBe(false);
    expect(isSessionExpiredShareError(null)).toBe(false);
  });
});
