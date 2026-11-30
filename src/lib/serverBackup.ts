/**
 * Time of the newest daily server backup (read-only metadata, no files).
 * Route: `GET /api/tracker/backup-status` (`server/pb_hooks/backup.pb.js`), needs a
 * signed-in user. `pb` touches `window`, so it is loaded lazily (like `shareLink.ts`).
 */

/** The date from the status response, or null when there is none / it is not a valid date. */
export function parseBackupStatus(body: unknown): Date | null {
  if (typeof body !== 'object' || body === null) return null;
  const at = (body as { lastBackupAt?: unknown }).lastBackupAt;
  if (typeof at !== 'string') return null;
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** `Laatste server-back-up: 30 nov 2026 03:23`, or `Nog geen server-back-up` without a date. */
export function backupStatusLabel(at: Date | null): string {
  if (!at) return 'Nog geen server-back-up';
  const text = at.toLocaleString('nl-NL', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  return `Laatste server-back-up: ${text}`;
}

/** Fetches the status; null on any failure (offline, old server): the line is then left out. */
export async function fetchLastServerBackup(): Promise<{ at: Date | null } | null> {
  try {
    const { pb } = await import('./pb');
    const body = await pb.send('/api/tracker/backup-status', { method: 'GET' });
    return { at: parseBackupStatus(body) };
  } catch {
    return null;
  }
}
