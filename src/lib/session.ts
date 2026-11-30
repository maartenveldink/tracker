import PocketBase, { BaseAuthStore, type RecordAuthResponse, type RecordModel } from 'pocketbase';
import { pb, hasStoredIdentity, USERS_COLLECTION } from './pb';
import {
  classifyAuthError,
  reloginIdentityCheck,
  shouldRefreshToken,
  tokenExpiresAtMs,
  type AuthFailure,
} from './authSession';

/**
 * Session upkeep against PocketBase (rules in `authSession.ts`). Used by the
 * sync engine and the share links; see `docs/design.multi-user-sync.md` →
 * "Sessie verlopen & opnieuw inloggen".
 */

let lastProactiveRefresh: number | null = null;
// The token the server last refused: don't ask again until it changes (relogin).
let refusedToken: string | null = null;
let inFlight: Promise<'ok' | AuthFailure> | null = null;

async function check(): Promise<'ok' | AuthFailure> {
  if (!hasStoredIdentity()) return 'session-expired';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
  const token = pb.authStore.token;
  if (refusedToken !== null && refusedToken === token) return 'session-expired';

  if (pb.authStore.isValid) {
    // Still valid: extend it before it runs out (no request when not needed).
    const now = Date.now();
    if (shouldRefreshToken(tokenExpiresAtMs(token), now, lastProactiveRefresh)) {
      lastProactiveRefresh = now;
      try {
        await pb.collection(USERS_COLLECTION).authRefresh();
      } catch (err) {
        // Offline or a hiccup: the current token still works, try again later.
        // But a server that refuses it (revoked, e.g. password changed) means
        // the session is over even though the token looks valid locally.
        if (classifyAuthError(err) === 'session-expired') {
          refusedToken = token;
          return 'session-expired';
        }
      }
    }
    return 'ok';
  }

  try {
    // Locally expired; the server may still accept it (clock skew). One try.
    await pb.collection(USERS_COLLECTION).authRefresh();
    return 'ok';
  } catch (err) {
    const kind = classifyAuthError(err);
    if (kind === 'session-expired') refusedToken = token;
    return kind;
  }
}

/**
 * Makes sure the stored session can be used for an API call right now:
 * `ok`, `offline` (no network, wait) or `session-expired` (log in again), or
 * `error`. Never clears the auth store or local data. Concurrent callers share
 * one check, so there is never more than one refresh request at a time.
 */
export function ensureSession(): Promise<'ok' | AuthFailure> {
  if (!inFlight) inFlight = check().finally(() => (inFlight = null));
  return inFlight;
}

/** True when the server already refused the current token (no request needed to know). */
export function isSessionRefused(): boolean {
  return refusedToken !== null && refusedToken === pb.authStore.token;
}

/**
 * After an API call failed with a 4xx while the token looked valid: ask the
 * server once (one `authRefresh`) whether the session still exists. PocketBase
 * treats a revoked token on normal endpoints as a guest (400/404, not 401).
 */
export async function verifySessionAfterRejection(): Promise<'ok' | AuthFailure> {
  const token = pb.authStore.token;
  try {
    await pb.collection(USERS_COLLECTION).authRefresh();
    return 'ok';
  } catch (err) {
    const kind = classifyAuthError(err);
    if (kind === 'session-expired') refusedToken = token;
    return kind;
  }
}

/**
 * The server answered 401 to an API call with the current token (revoked, e.g.
 * password changed elsewhere): treat it as expired until the user logs in again.
 */
export function markSessionRefused(): void {
  refusedToken = pb.authStore.token;
}

/** Thrown by `relogin*`; `message` is Dutch and can be shown as is. */
export class ReloginError extends Error {
  constructor(
    message: string,
    readonly reason: 'other-account' | 'no-identity',
  ) {
    super(message);
    this.name = 'ReloginError';
  }
}

const OTHER_ACCOUNT =
  'Dat is een ander account dan het account waarvan de gegevens op dit apparaat staan. Log in met hetzelfde account.';

/** Username (or e-mail) of the stored user, shown in the relogin sheet. */
export function storedIdentity(): string | null {
  const rec = pb.authStore.record;
  return (rec?.username as string | undefined) || (rec?.email as string | undefined) || null;
}

/**
 * Signs in on a throw-away client with an in-memory auth store, so nothing is
 * saved before we know it is the same user; only then the new token goes into
 * the app's auth store. Local data and sync cursors stay as they are.
 */
async function adopt(signIn: (client: PocketBase) => Promise<RecordAuthResponse<RecordModel>>): Promise<void> {
  const expectedId = pb.authStore.record?.id;
  if (!expectedId) throw new ReloginError('Er is geen account bekend op dit apparaat.', 'no-identity');
  const temp = new PocketBase(pb.baseURL, new BaseAuthStore());
  temp.autoCancellation(false);
  const res = await signIn(temp);
  if (reloginIdentityCheck(expectedId, res.record?.id) !== 'ok') {
    throw new ReloginError(OTHER_ACCOUNT, 'other-account');
  }
  // Another tab may have logged out or switched account meanwhile: don't overwrite that.
  if (pb.authStore.record?.id !== expectedId) throw new ReloginError(OTHER_ACCOUNT, 'other-account');
  refusedToken = null;
  lastProactiveRefresh = Date.now();
  pb.authStore.save(res.token, res.record);
}

/** Log in again as the stored user with a password (the password is never kept). */
export function reloginWithPassword(password: string): Promise<void> {
  const identity = storedIdentity();
  if (!identity) return Promise.reject(new ReloginError('Er is geen account bekend op dit apparaat.', 'no-identity'));
  return adopt(client => client.collection(USERS_COLLECTION).authWithPassword(identity, password));
}

/** Log in again as the stored user with Google. */
export function reloginWithGoogle(): Promise<void> {
  return adopt(client => client.collection(USERS_COLLECTION).authWithOAuth2({ provider: 'google' }));
}
