import { useEffect, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { ReloginError, storedIdentity } from '@/lib/session';
import { classifyAuthError } from '@/lib/authSession';
import { useAuth } from './AuthContext';

/** Google sign-in is only offered when explicitly enabled at build time (as on LoginPage). */
const GOOGLE_ENABLED = import.meta.env.VITE_ENABLE_GOOGLE_LOGIN === 'true';

interface ReloginSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a successful relogin (the sheet closes itself). */
  onSuccess?: () => void;
}

function messageFor(err: unknown): string {
  if (err instanceof ReloginError) return err.message;
  const kind = classifyAuthError(err);
  if (kind === 'offline') return 'Geen verbinding met de server. Probeer het opnieuw als je online bent.';
  if ((err as { status?: unknown } | null)?.status === 400) return 'Onjuist wachtwoord.';
  return 'Er ging iets mis. Probeer het opnieuw.';
}

/**
 * "Opnieuw inloggen" after the session expired: asks only the password of the
 * user already on this device. Does not log out, keeps all local data and
 * syncs pending changes right after (`useAuth().relogin`).
 */
export function ReloginSheet({ open, onOpenChange, onSuccess }: ReloginSheetProps) {
  const { relogin, reloginGoogle } = useAuth();
  const id = useId();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const identity = storedIdentity();

  // Never keep the password around once the sheet is closed.
  useEffect(() => {
    if (!open) {
      setPassword('');
      setError(null);
    }
  }, [open]);

  async function run(signIn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await signIn();
      setPassword('');
      onOpenChange(false);
      onSuccess?.();
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (password.length === 0) return setError('Vul je wachtwoord in.');
    void run(() => relogin(password));
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="mx-auto max-w-column" data-testid="relogin-sheet">
        <SheetHeader>
          <SheetTitle>Opnieuw inloggen</SheetTitle>
          <SheetDescription>
            Je gegevens op dit apparaat blijven staan. Na het inloggen worden je wijzigingen gesynchroniseerd.
          </SheetDescription>
        </SheetHeader>
        <form onSubmit={submit} className="mt-4 space-y-4">
          <div className="space-y-2">
            <Label htmlFor={`${id}-user`}>Gebruikersnaam</Label>
            <Input id={`${id}-user`} autoComplete="username" value={identity ?? ''} readOnly />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${id}-password`}>Wachtwoord</Label>
            <Input
              id={`${id}-password`}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </div>
          {error && (
            <p role="alert" className="text-small text-danger">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" className="w-full" disabled={busy}>
            {busy ? 'Bezig met inloggen…' : 'Inloggen'}
          </Button>
        </form>
        {GOOGLE_ENABLED && (
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="mt-2 w-full"
            disabled={busy}
            onClick={() => void run(reloginGoogle)}
          >
            Inloggen met Google
          </Button>
        )}
      </SheetContent>
    </Sheet>
  );
}
