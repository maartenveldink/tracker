import { useState } from 'react';
import { LogIn } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useSyncStatus } from '@/lib/sync';
import { useAuth } from './AuthContext';
import { ReloginSheet } from './ReloginSheet';

/**
 * Quiet notice on Home when the server refused the session: the app keeps
 * working locally, but nothing syncs until the user logs in again.
 */
export function SessionExpiredBanner() {
  const { mode } = useAuth();
  const { state } = useSyncStatus();
  const [open, setOpen] = useState(false);

  if (mode !== 'authed' || (state !== 'session-expired' && !open)) return null;

  return (
    <>
      {state === 'session-expired' && (
        <Card data-testid="session-expired-banner">
          <CardContent className="flex flex-col gap-2 p-3">
            <p role="status" className="text-small text-text">
              Je sessie is verlopen. Log opnieuw in om weer te synchroniseren.
            </p>
            <Button variant="outline" className="self-start" onClick={() => setOpen(true)}>
              <LogIn className="h-4 w-4" aria-hidden="true" />
              Opnieuw inloggen
            </Button>
          </CardContent>
        </Card>
      )}
      <ReloginSheet open={open} onOpenChange={setOpen} />
    </>
  );
}
