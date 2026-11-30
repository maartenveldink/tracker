import { useCallback, useEffect, useId, useState, useSyncExternalStore } from 'react';
import { Copy, FileText, Link2, LogIn, Share2 } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { ReloginSheet } from '@/features/auth/ReloginSheet';
import { backendConfigured, hasStoredIdentity } from '@/lib/pb';
import type { SharedWorkoutPayload } from '@/lib/sharedWorkout';
import {
  DEFAULT_SHARE_DAYS,
  SHARE_DAY_OPTIONS,
  createShareLink,
  formatExpiryDate,
  isSessionExpiredShareError,
  listShareLinks,
  revokeShareLink,
  shareLinkErrorMessage,
  type ShareLink,
} from '@/lib/shareLink';

function subscribeOnline(cb: () => void) {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

/** `navigator.onLine`, live. */
function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine);
}

const errorText = (err: unknown) => shareLinkErrorMessage(err, navigator.onLine);

/** Why links cannot be used right now (no server, login or network), or null. */
function unavailableReason(online: boolean): string | null {
  if (!backendConfigured()) return 'Een deellink kan alleen met een server. Deel de training als tekst.';
  if (!hasStoredIdentity()) return 'Log in om een deellink te maken.';
  if (!online) return 'Je bent offline. Maak een deellink als je weer verbinding hebt.';
  return null;
}

/** Shares a URL via the OS share sheet, else copies it. */
async function shareUrl(url: string, title: string): Promise<'shared' | 'copied' | 'none'> {
  if (navigator.share) {
    try {
      await navigator.share({ url, title });
      return 'shared';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return 'none';
    }
  }
  return copyUrl(url);
}

async function copyUrl(url: string): Promise<'copied' | 'none'> {
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'none';
  }
}

const daysLabel = (d: number) => `${d} ${d === 1 ? 'dag' : 'dagen'}`;

interface WorkoutShareSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workoutId: string;
  /** The payload of this summary, or the reason it cannot be shared as a link. */
  payload: { ok: true; value: SharedWorkoutPayload } | { ok: false; error: string };
  /** The plain-text share (fallback, also without a server). */
  onShareText: () => void;
}

/**
 * "Training delen": a public share link (contract `docs/shared-workout-format.md`)
 * with a chosen validity, the active links of this workout with "Intrekken", and
 * the plain-text share as fallback. Without a server, login or network the link
 * action is disabled with a short explanation.
 */
export function WorkoutShareSheet({ open, onOpenChange, workoutId, payload, onShareText }: WorkoutShareSheetProps) {
  const online = useOnline();
  const reason = unavailableReason(online);
  // A payload that cannot be built (nothing done, too large) blocks only creating;
  // the existing links stay visible and revocable.
  const payloadError = payload.ok ? null : payload.error;
  const reasonId = useId();
  const [expanded, setExpanded] = useState(false);
  const [days, setDays] = useState<number>(DEFAULT_SHARE_DAYS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [created, setCreated] = useState<ShareLink | null>(null);
  const [links, setLinks] = useState<ShareLink[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [toRevoke, setToRevoke] = useState<ShareLink | null>(null);
  // The session expired: what to retry after "Opnieuw inloggen" (null = no relogin needed).
  const [retryAfterLogin, setRetryAfterLogin] = useState<'create' | 'list' | null>(null);
  const [reloginOpen, setReloginOpen] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setLinks(await listShareLinks(workoutId));
      setListError(null);
    } catch (err) {
      setListError(errorText(err));
      if (isSessionExpiredShareError(err)) setRetryAfterLogin(r => r ?? 'list');
    }
  }, [workoutId]);

  // Load the active links once the link panel is open.
  useEffect(() => {
    if (open && expanded && reason === null) void refresh();
  }, [open, expanded, reason, refresh]);

  // A fresh sheet starts at the first step again.
  useEffect(() => {
    if (!open) {
      setExpanded(false);
      setCreated(null);
      setError(null);
      setStatus('');
      setDays(DEFAULT_SHARE_DAYS);
      setRetryAfterLogin(null);
    }
  }, [open]);

  function afterRelogin() {
    const retry = retryAfterLogin;
    setRetryAfterLogin(null);
    setListError(null);
    if (retry === 'create') void makeLink();
    else void refresh();
  }

  async function makeLink() {
    if (!payload.ok || busy) return;
    setBusy(true);
    setError(null);
    setStatus('');
    try {
      const link = await createShareLink(payload.value, workoutId, days);
      setCreated(link);
      setStatus('Link gemaakt.');
      setRetryAfterLogin(null);
      void refresh();
    } catch (err) {
      setError(errorText(err));
      if (isSessionExpiredShareError(err)) setRetryAfterLogin('create');
    } finally {
      setBusy(false);
    }
  }

  async function copy(link: ShareLink) {
    setStatus((await copyUrl(link.url)) === 'copied' ? 'Link gekopieerd.' : 'Kopiëren lukte niet; selecteer de link.');
  }

  async function share(link: ShareLink) {
    const title = payload.ok ? payload.value.title : 'Training';
    const result = await shareUrl(link.url, title);
    if (result === 'copied') setStatus('Link gekopieerd.');
  }

  async function revoke() {
    const link = toRevoke;
    setToRevoke(null);
    if (!link) return;
    try {
      await revokeShareLink(link.id);
      if (created?.id === link.id) setCreated(null);
      setStatus('Link ingetrokken.');
    } catch (err) {
      setListError(errorText(err));
      if (isSessionExpiredShareError(err)) setRetryAfterLogin(r => r ?? 'list');
    }
    void refresh();
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="mx-auto max-w-column">
        <SheetHeader>
          <SheetTitle>Training delen</SheetTitle>
          <SheetDescription>Deel een link naar deze samenvatting, of de training als tekst.</SheetDescription>
        </SheetHeader>

        <section aria-label="Deellink" className="mt-4 flex flex-col gap-3" data-testid="share-link-section">
          {!expanded || reason !== null ? (
            <>
              <Button
                size="lg"
                className="w-full"
                disabled={reason !== null}
                aria-describedby={reason !== null ? reasonId : undefined}
                onClick={() => setExpanded(true)}
              >
                <Link2 className="h-4 w-4" aria-hidden="true" />
                Deellink maken
              </Button>
              {reason !== null ? (
                <p id={reasonId} className="text-caption text-muted" data-testid="share-link-unavailable">
                  {reason}
                </p>
              ) : (
                <p className="text-caption text-muted">
                  Iedereen met de link ziet deze samenvatting, zonder notities of persoonlijke gegevens.
                </p>
              )}
            </>
          ) : (
            <>
              <div role="group" aria-labelledby={`${reasonId}-days`}>
                <p id={`${reasonId}-days`} className="mb-2 text-small font-semibold text-text">
                  Geldig voor (dagen)
                </p>
                <div className="grid grid-cols-5 gap-2">
                  {SHARE_DAY_OPTIONS.map(d => (
                    <Chip
                      key={d}
                      selected={days === d}
                      aria-label={daysLabel(d)}
                      className="px-0"
                      onClick={() => setDays(d)}
                    >
                      {d}
                    </Chip>
                  ))}
                </div>
              </div>
              <Button
                size="lg"
                className="w-full"
                disabled={busy || payloadError !== null}
                aria-describedby={payloadError !== null ? `${reasonId}-payload` : undefined}
                onClick={() => void makeLink()}
              >
                <Link2 className="h-4 w-4" aria-hidden="true" />
                {busy ? 'Link maken…' : 'Link maken'}
              </Button>
              {payloadError !== null && (
                <p id={`${reasonId}-payload`} className="text-caption text-muted">
                  {payloadError}
                </p>
              )}
              {error && (
                <p role="alert" className="text-caption text-danger">
                  {error}
                </p>
              )}
              {retryAfterLogin !== null && (
                <Button variant="outline" className="w-full" onClick={() => setReloginOpen(true)}>
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  Opnieuw inloggen
                </Button>
              )}

              {created && (
                <div className="flex flex-col gap-2 rounded-row border bg-background p-3" data-testid="share-link-created">
                  <p className="select-all break-all text-small text-text">{created.url}</p>
                  <p className="text-caption text-muted">Geldig tot {formatExpiryDate(created.expiresAt)}</p>
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="outline" onClick={() => void copy(created)}>
                      <Copy className="h-4 w-4" aria-hidden="true" />
                      Kopieer
                    </Button>
                    <Button variant="outline" onClick={() => void share(created)}>
                      <Share2 className="h-4 w-4" aria-hidden="true" />
                      Deel
                    </Button>
                  </div>
                </div>
              )}

              <p role="status" className="text-caption text-accent-2" data-testid="share-link-status">
                {status}
              </p>

              <div>
                <h3 className="mb-2 text-caption font-semibold uppercase tracking-[0.08em] text-muted">
                  Actieve links voor deze training
                </h3>
                {listError ? (
                  <p role="alert" className="text-caption text-danger">
                    {listError}
                  </p>
                ) : links === null ? (
                  <p className="text-caption text-muted">Laden…</p>
                ) : links.length === 0 ? (
                  <p className="text-caption text-muted">Nog geen actieve links.</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {links.map(link => {
                      const until = formatExpiryDate(link.expiresAt);
                      return (
                        <li
                          key={link.id}
                          className="flex items-center gap-2 rounded-row border px-3 py-1"
                          data-testid="share-link-row"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-small text-text">…/s/{link.token.slice(0, 8)}…</p>
                            <p className="text-caption text-muted">Geldig tot {until}</p>
                          </div>
                          <Button
                            variant="ghost"
                            className="shrink-0 hover:text-danger"
                            aria-label={`Link geldig tot ${until} intrekken`}
                            onClick={() => setToRevoke(link)}
                          >
                            Intrekken
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </>
          )}
        </section>

        <div className="mt-4 border-t pt-4">
          <Button
            variant="outline"
            className="w-full"
            onClick={() => {
              onOpenChange(false);
              onShareText();
            }}
          >
            <FileText className="h-4 w-4" aria-hidden="true" />
            Als tekst delen
          </Button>
        </div>

        <ConfirmDialog
          open={toRevoke !== null}
          title="Link intrekken?"
          message="Wie deze link heeft, kan de training daarna niet meer bekijken."
          confirmLabel="Intrekken"
          variant="danger"
          onConfirm={() => void revoke()}
          onCancel={() => setToRevoke(null)}
        />
        <ReloginSheet
          open={reloginOpen}
          onOpenChange={setReloginOpen}
          onSuccess={afterRelogin}
        />
      </SheetContent>
    </Sheet>
  );
}
