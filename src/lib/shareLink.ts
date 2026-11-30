import { isSharedWorkoutPayload, type SharedWorkoutPayload } from './sharedWorkout';

/**
 * Public share links of a workout summary (contract: `docs/shared-workout-format.md`).
 * A link is a record in the PocketBase collection `shared_workouts`; the public
 * page is `/s/<token>`. The top of this file is pure (tested in Node); the
 * network functions load `pb`/sync lazily because `pb` touches `window` on load.
 */

export const SHARE_COLLECTION = 'shared_workouts';
export const DEFAULT_SHARE_DAYS = 7;
export const MAX_SHARE_DAYS = 90;
export const SHARE_DAY_OPTIONS = [1, 3, 7, 14, 30] as const;

const DAY_MS = 86_400_000;

/** An error with a Dutch message that can be shown as is. */
export class ShareLinkError extends Error {
  constructor(
    message: string,
    /** `session-expired`: the sheet offers "Opnieuw inloggen" and then tries again. */
    readonly code?: 'session-expired',
  ) {
    super(message);
    this.name = 'ShareLinkError';
  }
}

const SESSION_EXPIRED = 'Je sessie is verlopen. Log opnieuw in om een link te maken.';

export interface ShareLink {
  /** PocketBase record id (only for revoking; never in the URL). */
  id: string;
  token: string;
  url: string;
  expiresAt: Date;
  created: Date | null;
}

// --- Pure helpers ---

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function toBase64Url(bytes: Uint8Array): string {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      out += BASE64URL[(value >> bits) & 63];
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE64URL[(value << (6 - bits)) & 63];
  return out;
}

/** 128 random bits as base64url without padding: 22 characters `[A-Za-z0-9_-]`. */
export function generateShareToken(
  fill: (bytes: Uint8Array) => Uint8Array = bytes => crypto.getRandomValues(bytes),
): string {
  return toBase64Url(fill(new Uint8Array(16)));
}

/** `${origin}/s/${token}`. */
export function shareLinkUrl(token: string, origin: string): string {
  return `${origin.replace(/\/+$/, '')}/s/${token}`;
}

/** Now + `days` whole days; throws for anything outside 1..90. */
export function expiresAtFor(days: number, now: Date = new Date()): Date {
  if (!Number.isInteger(days) || days < 1 || days > MAX_SHARE_DAYS) {
    throw new ShareLinkError(`Kies een geldigheid van 1 tot ${MAX_SHARE_DAYS} dagen.`);
  }
  return new Date(now.getTime() + days * DAY_MS);
}

const WEEKDAYS = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

/** "za 6 dec" (local time), with the year when it is not this year: "ma 4 jan 2027". */
export function formatExpiryDate(date: Date, now: Date = new Date()): string {
  const base = `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return date.getFullYear() === now.getFullYear() ? base : `${base} ${date.getFullYear()}`;
}

/** PocketBase returns `2026-12-06 10:00:00.000Z`; `Date` wants a `T`. */
export function parsePbDate(value: string): Date {
  return new Date(value.includes('T') ? value : value.replace(' ', 'T'));
}

interface ShareRecordLike {
  id?: unknown;
  token?: unknown;
  expiresAt?: unknown;
  created?: unknown;
}

/** Records → active links (expiresAt in the future), newest first. */
export function toShareLinks(records: ShareRecordLike[], now: Date, origin: string): ShareLink[] {
  const links: ShareLink[] = [];
  for (const r of records) {
    if (typeof r.id !== 'string' || typeof r.token !== 'string' || typeof r.expiresAt !== 'string') continue;
    const expiresAt = parsePbDate(r.expiresAt);
    if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) continue;
    const created = typeof r.created === 'string' && r.created ? parsePbDate(r.created) : null;
    links.push({
      id: r.id,
      token: r.token,
      url: shareLinkUrl(r.token, origin),
      expiresAt,
      created: created && !Number.isNaN(created.getTime()) ? created : null,
    });
  }
  const time = (l: ShareLink) => (l.created ?? l.expiresAt).getTime();
  return links.sort((a, b) => time(b) - time(a));
}

interface ErrorLike {
  status?: unknown;
  isAbort?: unknown;
  message?: unknown;
  response?: { message?: unknown; data?: unknown } | null;
}

const asErrorLike = (err: unknown): ErrorLike => (typeof err === 'object' && err !== null ? err : {}) as ErrorLike;

/** The server's "Maximaal 50 actieve links" answer. */
function isLimitError(err: unknown): boolean {
  const e = asErrorLike(err);
  // The hook's BadRequestError lands in `message`; a field error would sit in `response.data`.
  let data = '';
  try {
    data = JSON.stringify(e.response?.data ?? '');
  } catch {
    // ignore
  }
  return /maximaal\s*50/i.test([e.message, e.response?.message, data].filter(m => typeof m === 'string').join(' '));
}

const OFFLINE = 'Je bent offline. Maak de link als je weer verbinding hebt.';

/** A Dutch message for any error from creating/listing/revoking a link. */
export function shareLinkErrorMessage(err: unknown, online: boolean): string {
  if (err instanceof ShareLinkError) return err.message;
  if (!online) return OFFLINE;
  const e = asErrorLike(err);
  const status = typeof e.status === 'number' ? e.status : undefined;
  if (status === 0 || e.isAbort === true) return OFFLINE;
  if (status === 401 || status === 403) return SESSION_EXPIRED;
  if (isLimitError(err)) {
    return 'Je hebt al 50 actieve links. Trek er een in of wacht tot er een verloopt.';
  }
  if (status === 400) {
    return 'De server heeft de link geweigerd. Controleer de geldigheid en probeer het opnieuw zodra de training gesynchroniseerd is.';
  }
  if (status === 404) return 'Delen via een link is nog niet beschikbaar op de server.';
  return 'Dat is mislukt. Probeer het later opnieuw.';
}

/** True when the error means "log in again" (the sheet then shows "Opnieuw inloggen"). */
export function isSessionExpiredShareError(err: unknown): boolean {
  if (err instanceof ShareLinkError) return err.code === 'session-expired';
  const status = asErrorLike(err).status;
  return status === 401 || status === 403;
}

// --- Network (PocketBase) ---

function isOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function origin(): string {
  return window.location.origin;
}

/** Throws a ShareLinkError when a link cannot be made right now. */
async function requireSession() {
  const { pb, backendConfigured, hasStoredIdentity } = await import('./pb');
  if (!backendConfigured()) throw new ShareLinkError('Delen via een link kan alleen met een server.');
  if (!hasStoredIdentity()) throw new ShareLinkError('Log in om een link te maken.');
  if (!isOnline()) throw new ShareLinkError(OFFLINE);
  const { ensureSession } = await import('./session');
  const session = await ensureSession();
  if (session === 'offline') throw new ShareLinkError(OFFLINE);
  if (session === 'session-expired') {
    const { setSyncState } = await import('./sync');
    setSyncState('session-expired');
    throw new ShareLinkError(SESSION_EXPIRED, 'session-expired');
  }
  if (session === 'error') throw new ShareLinkError('De server is nu niet bereikbaar. Probeer het later opnieuw.');
  const owner = pb.authStore.record?.id;
  if (!owner) throw new ShareLinkError('Log in om een link te maken.');
  return { pb, owner };
}

async function withMessage<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ShareLinkError) throw err;
    const message = shareLinkErrorMessage(err, isOnline());
    throw new ShareLinkError(message, isSessionExpiredShareError(err) ? 'session-expired' : undefined);
  }
}

/**
 * Creates a share link for `workoutId`, valid for `days` (1..90). Syncs first,
 * because the server only accepts a link for a workout it already has.
 */
export function createShareLink(payload: SharedWorkoutPayload, workoutId: string, days: number): Promise<ShareLink> {
  return withMessage(async () => {
    if (!isSharedWorkoutPayload(payload)) throw new ShareLinkError('Kon de deellink niet opbouwen (ongeldige gegevens).');
    const expiresAt = expiresAtFor(days);
    const { pb, owner } = await requireSession();
    const { syncNow } = await import('./sync');
    const create = () =>
      pb.collection(SHARE_COLLECTION).create({
        token: generateShareToken(),
        owner,
        workoutId,
        payload,
        title: payload.title,
        expiresAt: expiresAt.toISOString(),
      });
    await syncNow().catch(() => undefined);
    // The workout may not be on the server yet: `syncNow` returns at once while a
    // sync is running (it only queues one). On a 400 that is not the limit, sync
    // again and retry with a growing pause (a fresh token each attempt).
    const pauses = [1500, 3000];
    let record;
    for (let attempt = 0; ; attempt++) {
      try {
        record = await create();
        break;
      } catch (err) {
        if (attempt >= pauses.length || asErrorLike(err).status !== 400 || isLimitError(err)) throw err;
        await new Promise(resolve => setTimeout(resolve, pauses[attempt]));
        await syncNow().catch(() => undefined);
      }
    }
    const [link] = toShareLinks([record], new Date(0), origin());
    if (!link) throw new ShareLinkError('De link is gemaakt, maar kon niet worden gelezen. Vernieuw de lijst.');
    return link;
  });
}

/** Active (not expired) links of one workout, newest first. */
export function listShareLinks(workoutId: string): Promise<ShareLink[]> {
  return withMessage(async () => {
    const { pb } = await requireSession();
    const records = await pb.collection(SHARE_COLLECTION).getFullList({
      filter: pb.filter('workoutId = {:workoutId}', { workoutId }),
      fields: 'id,token,expiresAt,created',
    });
    return toShareLinks(records, new Date(), origin());
  });
}

/** Revokes (deletes) a link; the public page then answers 404. */
export function revokeShareLink(id: string): Promise<void> {
  return withMessage(async () => {
    const { pb } = await requireSession();
    await pb.collection(SHARE_COLLECTION).delete(id);
  });
}

/**
 * Best effort when a workout is deleted: remove its links right away (the
 * server also cascades on the tombstone). Never throws and gives up after `timeoutMs`.
 */
export async function deleteShareLinksForWorkout(workoutId: string, timeoutMs = 3000): Promise<void> {
  const run = async () => {
    const { pb, backendConfigured, hasStoredIdentity } = await import('./pb');
    if (!backendConfigured() || !hasStoredIdentity() || !isOnline() || !pb.authStore.isValid) return;
    const records = await pb.collection(SHARE_COLLECTION).getFullList({
      filter: pb.filter('workoutId = {:workoutId}', { workoutId }),
      fields: 'id',
    });
    await Promise.all(records.map(r => pb.collection(SHARE_COLLECTION).delete(r.id)));
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([run(), new Promise<void>(resolve => (timer = setTimeout(resolve, timeoutMs)))]);
  } catch {
    // Silent: deleting the workout must never fail because of its links.
  } finally {
    clearTimeout(timer);
  }
}
