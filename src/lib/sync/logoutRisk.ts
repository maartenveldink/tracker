import type { SyncState } from './status';

/**
 * Pure rules for the "Uitloggen?" dialog. Logging out wipes the local copy
 * (`clearAllData`), so changes that never reached the server would be lost.
 */

interface RowLike {
  dirty?: unknown;
  isDefault?: unknown;
}

/** Rows waiting to be pushed; default library rows are never synced, so they don't count. */
export function countUnsyncedRows(rows: RowLike[]): number {
  return rows.filter(r => r.dirty === 1 && r.isDefault !== true).length;
}

export interface LogoutRisk {
  /** Show the warning + "Eerst back-up maken". */
  warn: boolean;
  message: string | null;
}

export function logoutRisk(unsynced: number, state: SyncState): LogoutRisk {
  const expired = state === 'session-expired';
  if (unsynced <= 0 && !expired) return { warn: false, message: null };
  const parts: string[] = [];
  if (unsynced > 0) {
    const what = unsynced === 1 ? '1 wijziging' : `${unsynced} wijzigingen`;
    parts.push(`Er ${unsynced === 1 ? 'staat' : 'staan'} nog ${what} op dit apparaat die niet ${unsynced === 1 ? 'is' : 'zijn'} gesynchroniseerd. Uitloggen wist die definitief.`);
  }
  if (expired) {
    parts.push(
      unsynced > 0
        ? 'Je sessie is verlopen: log liever eerst opnieuw in, dan worden ze alsnog gesynchroniseerd.'
        : 'Je sessie is verlopen, dus synchroniseren kan nu niet. Log liever eerst opnieuw in.',
    );
  }
  parts.push('Maak eerst een back-up als je twijfelt.');
  return { warn: true, message: parts.join(' ') };
}
