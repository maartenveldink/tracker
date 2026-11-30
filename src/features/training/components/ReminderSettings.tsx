import { useEffect, useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { updateSettings, useSettings } from '@/hooks/useSettings';
import { notificationPermission, requestNotificationPermission, type NotifyPermission } from '@/lib/localNotification';
import { backendConfigured } from '@/lib/pb';
import { isPushReminderOn } from '@/lib/reminderStorage';
import { disablePush, enablePush, getPushState, type EnableResult, type PushState } from '@/lib/pushSubscription';

const WEEKDAYS = [
  { index: 0, short: 'ma', long: 'maandag' },
  { index: 1, short: 'di', long: 'dinsdag' },
  { index: 2, short: 'wo', long: 'woensdag' },
  { index: 3, short: 'do', long: 'donderdag' },
  { index: 4, short: 'vr', long: 'vrijdag' },
  { index: 5, short: 'za', long: 'zaterdag' },
  { index: 6, short: 'zo', long: 'zondag' },
];

const PUSH_HINT: Record<PushState, string> = {
  on: 'Je krijgt een melding "Tijd om te trainen", ook als de app dicht is. Er gaan geen trainingsgegevens mee.',
  off: 'Een melding "Tijd om te trainen", ook als de app dicht is. Er gaan geen trainingsgegevens mee.',
  unsupported: 'Dit apparaat of deze browser ondersteunt geen pushmeldingen (op een iPhone alleen vanuit de app op het beginscherm).',
  unavailable: 'Pushmeldingen zijn niet beschikbaar op deze server.',
  offline: 'Pushmeldingen instellen kan alleen online en ingelogd.',
};

const ENABLE_ERROR: Partial<Record<EnableResult, string>> = {
  denied: 'Meldingen zijn geblokkeerd in je browser: sta ze toe en probeer het opnieuw.',
  failed: 'Aanzetten is mislukt. Probeer het later opnieuw.',
};

/** Settings rows for the training reminder: local (4a, see `lib/reminders.ts`) + push per device (4b). */
export function ReminderSettings() {
  const settings = useSettings();
  const [permission, setPermission] = useState<NotifyPermission>(() => notificationPermission());
  const enabled = settings.reminderEnabled === true;
  const days = settings.reminderDays ?? [];
  const hasBackend = backendConfigured();
  // null while checking.
  const [push, setPush] = useState<PushState | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);

  // Checked on open and again when the device comes back online.
  const [check, setCheck] = useState(0);
  useEffect(() => {
    if (!hasBackend || !enabled) return;
    let alive = true;
    void getPushState().then((state) => {
      if (alive) setPush(state);
    });
    return () => {
      alive = false;
    };
  }, [hasBackend, enabled, check]);
  useEffect(() => {
    if (push !== 'offline') return;
    const retry = () => setCheck((n) => n + 1);
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [push]);
  // Offline the server state is unknown, but a device that had push on can still switch it off.
  const pushOn = push === 'on' || (push === 'offline' && isPushReminderOn());

  async function toggle(on: boolean) {
    await updateSettings({ reminderEnabled: on });
    // Ask only now, on the user's own switch.
    if (on) setPermission(await requestNotificationPermission());
    // Off keeps the push subscription: the server reads the synced setting and stops
    // pushing; turning the reminder back on brings push back on every device.
  }

  async function togglePush(on: boolean) {
    setPushBusy(true);
    setPushError(null);
    try {
      if (on) {
        const result = await enablePush();
        setPermission(notificationPermission());
        if (result === 'on' || result === 'unsupported' || result === 'unavailable' || result === 'offline') {
          setPush(result);
        } else {
          setPushError(ENABLE_ERROR[result] ?? null);
        }
      } else {
        await disablePush();
        setPush(push === 'offline' ? 'offline' : 'off');
      }
    } finally {
      setPushBusy(false);
    }
  }

  return (
    <>
      <div className="flex min-h-14 items-center justify-between gap-3 py-2">
        <div className="min-w-0 flex-1">
          <Label htmlFor="reminder-enabled" className="cursor-pointer text-body font-normal">
            Trainingsherinnering
          </Label>
          <p id="reminder-hint" className="text-caption text-muted">
            {pushOn
              ? 'Op dit apparaat komt de herinnering ook als de app dicht is.'
              : hasBackend
                ? 'Zonder pushmelding verschijnt de herinnering alleen als je de app opent.'
                : 'Let op: de herinnering verschijnt alleen als je de app opent, niet op de achtergrond.'}
          </p>
        </div>
        <Switch
          id="reminder-enabled"
          aria-describedby="reminder-hint"
          checked={enabled}
          onCheckedChange={(checked) => void toggle(checked)}
        />
      </div>

      {enabled && (
        <div className="space-y-3 py-3" data-testid="reminder-options">
          <div role="group" aria-label="Herinneren op">
            <p className="text-body">Dagen</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {WEEKDAYS.map((d) => {
                const on = days.includes(d.index);
                return (
                  <button
                    key={d.index}
                    type="button"
                    aria-pressed={on}
                    aria-label={d.long}
                    onClick={() =>
                      void updateSettings({
                        reminderDays: on ? days.filter((x) => x !== d.index) : [...days, d.index].sort((a, b) => a - b),
                      })
                    }
                    className={cn(
                      'h-touch min-w-touch rounded-button border px-3 text-small font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      on ? 'border-accent bg-accent/15 text-text' : 'border-line-strong bg-bg text-muted',
                    )}
                  >
                    {d.short}
                  </button>
                );
              })}
            </div>
            {days.length === 0 && <p className="mt-2 text-caption text-muted">Kies minstens één dag, anders komt er geen herinnering.</p>}
          </div>

          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="reminder-time" className="text-body font-normal">
              Vanaf
            </Label>
            <Input
              id="reminder-time"
              type="time"
              value={settings.reminderTime}
              onChange={(e) => {
                if (/^\d{2}:\d{2}$/.test(e.target.value)) void updateSettings({ reminderTime: e.target.value });
              }}
              className="h-touch w-32 text-base"
            />
          </div>

          {hasBackend && (
            <div className="flex min-h-14 items-center justify-between gap-3 py-2" data-testid="reminder-push">
              <div className="min-w-0 flex-1">
                <Label htmlFor="reminder-push" className="cursor-pointer text-body font-normal">
                  Pushmelding op dit apparaat
                </Label>
                <p id="reminder-push-hint" className="text-caption text-muted" aria-live="polite">
                  {push === null ? 'Controleren…' : PUSH_HINT[push]}
                  {pushError && <span className="block text-danger">{pushError}</span>}
                </p>
              </div>
              <Switch
                id="reminder-push"
                aria-describedby="reminder-push-hint"
                checked={pushOn}
                disabled={pushBusy || (!pushOn && push !== 'off')}
                onCheckedChange={(checked) => void togglePush(checked)}
              />
            </div>
          )}

          <p className="text-caption text-muted" data-testid="reminder-permission">
            {permission === 'granted' && 'Meldingen staan aan: je krijgt ook een melding als je de app opent.'}
            {permission === 'default' && 'Geen toestemming voor meldingen gegeven: je ziet alleen de kaart op Vandaag.'}
            {permission === 'denied' && 'Meldingen zijn geblokkeerd in je browser: je ziet alleen de kaart op Vandaag.'}
            {permission === 'unsupported' && 'Dit apparaat ondersteunt geen meldingen: je ziet alleen de kaart op Vandaag.'}
          </p>
        </div>
      )}
    </>
  );
}
