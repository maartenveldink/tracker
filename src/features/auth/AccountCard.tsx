import { useEffect, useState } from 'react';
import { LogOut, LogIn, RefreshCw, Check, CloudOff, AlertTriangle, KeyRound, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAuth } from './AuthContext';
import { ReloginSheet } from './ReloginSheet';
import { useSyncStatus, syncNow, countUnsyncedChanges, type SyncState } from '@/lib/sync';
import { logoutRisk } from '@/lib/sync/logoutRisk';
import { exportAllData, downloadExport } from '@/lib/exportData';

const STATUS_LABEL: Record<SyncState, string> = {
  idle: 'Nog niet gesynct',
  syncing: 'Bezig met synchroniseren…',
  synced: 'Gesynchroniseerd',
  offline: 'Offline — wijzigingen worden later gesynct',
  'session-expired': 'Sessie verlopen — log opnieuw in om te synchroniseren',
  error: 'Synchronisatie mislukt',
};

function StatusIcon({ state }: { state: SyncState }) {
  if (state === 'syncing') return <RefreshCw className="h-4 w-4 animate-spin" />;
  if (state === 'synced') return <Check className="h-4 w-4 text-primary" />;
  if (state === 'offline') return <CloudOff className="h-4 w-4 text-muted" />;
  if (state === 'session-expired') return <KeyRound className="h-4 w-4 text-danger" />;
  if (state === 'error') return <AlertTriangle className="h-4 w-4 text-danger" />;
  return <RefreshCw className="h-4 w-4 text-muted" />;
}

export function AccountCard() {
  const { mode, hasBackend, username, logout, goToLogin } = useAuth();
  const { state } = useSyncStatus();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [reloginOpen, setReloginOpen] = useState(false);
  // Pending (dirty) rows, counted when the logout dialog opens; null while counting.
  const [unsynced, setUnsynced] = useState<number | null>(null);
  const [backup, setBackup] = useState<'idle' | 'done' | 'failed'>('idle');
  const risk = unsynced === null ? null : logoutRisk(unsynced, state);

  useEffect(() => {
    if (!confirmOpen) return;
    let live = true;
    setUnsynced(null);
    setBackup('idle');
    countUnsyncedChanges()
      .then(n => live && setUnsynced(n))
      // Can't count: assume there may be pending changes rather than hide the warning.
      .catch(() => live && setUnsynced(1));
    return () => {
      live = false;
    };
  }, [confirmOpen]);

  async function makeBackup() {
    try {
      downloadExport(await exportAllData());
      setBackup('done');
    } catch {
      setBackup('failed');
    }
  }

  return (
    <section className="space-y-1.5">
      <h2 className="px-0.5 text-caption font-semibold uppercase tracking-[0.08em] text-muted">Account</h2>
      <Card className="space-y-3 p-4">
        {mode === 'authed' ? (
          <>
            <div className="text-body">
              Ingelogd als <span className="font-semibold">{username ?? 'onbekend'}</span>
            </div>
            <div className="flex items-center gap-2 text-small text-muted">
              <StatusIcon state={state} />
              {STATUS_LABEL[state]}
            </div>
            {state === 'session-expired' && (
              <div className="space-y-2" data-testid="account-session-expired">
                <p className="text-small text-text">
                  Je sessie is verlopen. Log opnieuw in om weer te synchroniseren; je gegevens op dit apparaat blijven staan.
                </p>
                <Button onClick={() => setReloginOpen(true)}>
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  Opnieuw inloggen
                </Button>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => void syncNow()} disabled={state === 'syncing'}>
                <RefreshCw className="h-4 w-4" />
                Nu synchroniseren
              </Button>
              <Button variant="outline" size="sm" onClick={() => setConfirmOpen(true)}>
                <LogOut className="h-4 w-4" />
                Uitloggen
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2 text-small text-muted">
              <CloudOff className="h-4 w-4" />
              Lokaal — je data staat alleen op dit apparaat
            </div>
            {hasBackend && (
              <Button variant="outline" size="sm" onClick={goToLogin}>
                <LogIn className="h-4 w-4" />
                Inloggen of account aanmaken
              </Button>
            )}
          </>
        )}
      </Card>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Uitloggen?</DialogTitle>
            <DialogDescription>
              Zorg dat je wijzigingen zijn gesynchroniseerd. Bij uitloggen wordt de
              lokale kopie van je gegevens op dit apparaat gewist; na opnieuw
              inloggen worden ze weer opgehaald.
            </DialogDescription>
          </DialogHeader>
          {risk?.warn && (
            <div className="space-y-2 rounded-row border border-danger/50 p-3" data-testid="logout-unsynced-warning">
              <p role="alert" className="flex gap-2 text-small text-text">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
                {risk.message}
              </p>
              <Button variant="outline" className="w-full" onClick={() => void makeBackup()}>
                <Download className="h-4 w-4" aria-hidden="true" />
                Eerst back-up maken (JSON-export)
              </Button>
              {backup !== 'idle' && (
                <p role="status" className="text-caption text-muted">
                  {backup === 'done' ? 'Back-up gedownload.' : 'Back-up maken mislukt.'}
                </p>
              )}
              {state === 'session-expired' && (
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => {
                    setConfirmOpen(false);
                    setReloginOpen(true);
                  }}
                >
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  Opnieuw inloggen
                </Button>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmOpen(false)}>Annuleren</Button>
            <Button variant="destructive" disabled={risk === null} onClick={() => void logout()}>
              {risk?.warn ? 'Toch uitloggen' : 'Uitloggen'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ReloginSheet open={reloginOpen} onOpenChange={setReloginOpen} />
    </section>
  );
}
