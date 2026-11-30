/**
 * Pure session helpers (no `pb` import, tested in Node). See
 * `docs/design.multi-user-sync.md` → "Sessie verlopen & opnieuw inloggen".
 *
 * The PocketBase token can only be refreshed while it is still valid. The app
 * therefore extends it *before* it expires (`shouldRefreshToken`), and tells an
 * expired session apart from being offline (`classifyAuthError`).
 */

const DAY_MS = 86_400_000;

/** Extend the session once fewer than 7 days are left. */
export const REFRESH_BEFORE_MS = 7 * DAY_MS;

/**
 * At most one proactive refresh per 10 minutes. With a token duration below
 * 7 days every new token is "almost expired" again; this keeps that from turning
 * every sync tick into an extra request.
 */
export const MIN_REFRESH_INTERVAL_MS = 10 * 60_000;

function base64UrlDecode(part: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) return null;
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  try {
    return atob(padded);
  } catch {
    return null;
  }
}

/** The token's `exp` as epoch ms, or null for an empty/broken token or one without `exp`. */
export function tokenExpiresAtMs(token: string): number | null {
  const parts = token.split('.');
  const body = parts[1];
  if (parts.length !== 3 || body === undefined) return null;
  const json = base64UrlDecode(body);
  if (json === null) return null;
  try {
    const payload: unknown = JSON.parse(json);
    if (typeof payload !== 'object' || payload === null) return null;
    const exp = (payload as { exp?: unknown }).exp;
    return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/** Ms until the token expires (negative when expired), or null when unreadable. */
export function tokenExpiresInMs(token: string, now: number = Date.now()): number | null {
  const exp = tokenExpiresAtMs(token);
  return exp === null ? null : exp - now;
}

/**
 * True when a still-valid token should be extended now: it expires within
 * `REFRESH_BEFORE_MS` and the last proactive refresh is long enough ago.
 * An expired or unreadable token is never "refreshed" here: that cannot work
 * and needs a new login (`classifyAuthError` → `session-expired`).
 */
export function shouldRefreshToken(expiresAtMs: number | null, now: number, lastRefreshAt: number | null): boolean {
  if (expiresAtMs === null || expiresAtMs <= now) return false;
  if (expiresAtMs - now >= REFRESH_BEFORE_MS) return false;
  return lastRefreshAt === null || now - lastRefreshAt >= MIN_REFRESH_INTERVAL_MS;
}

export type AuthFailure = 'offline' | 'session-expired' | 'error';

/**
 * What a failed auth call (`authRefresh`, or an API call rejected for its token)
 * means: no network → `offline` (just wait); the server answered and refused
 * the session (400/401/403/404) → `session-expired` (log in again); anything
 * else (5xx, rate limit, unknown) → `error`.
 */
export function classifyAuthError(err: unknown): AuthFailure {
  if (typeof err !== 'object' || err === null) return 'error';
  const { status, isAbort } = err as { status?: unknown; isAbort?: unknown };
  if (isAbort === true || status === 0) return 'offline';
  if (status === 400 || status === 401 || status === 403 || status === 404) return 'session-expired';
  return 'error';
}

/**
 * Logging in again must be the same account as the one whose data is on this
 * device; another account would mix local data of two users.
 */
export function reloginIdentityCheck(
  storedUserId: string | undefined,
  newUserId: string | undefined,
): 'ok' | 'other-account' {
  return storedUserId && newUserId && storedUserId === newUserId ? 'ok' : 'other-account';
}
