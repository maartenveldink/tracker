import { useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { updateSettings, useSettings } from '@/hooks/useSettings';
import { notificationPermission, requestNotificationPermission, type NotifyPermission } from '@/lib/localNotification';

const WEEKDAYS = [
  { index: 0, short: 'ma', long: 'maandag' },
  { index: 1, short: 'di', long: 'dinsdag' },
  { index: 2, short: 'wo', long: 'woensdag' },
  { index: 3, short: 'do', long: 'donderdag' },
  { index: 4, short: 'vr', long: 'vrijdag' },
  { index: 5, short: 'za', long: 'zaterdag' },
  { index: 6, short: 'zo', long: 'zondag' },
];

/** Settings rows for the local training reminder (see `lib/reminders.ts`). */
export function ReminderSettings() {
  const settings = useSettings();
  const [permission, setPermission] = useState<NotifyPermission>(() => notificationPermission());
  const enabled = settings.reminderEnabled === true;
  const days = settings.reminderDays ?? [];

  async function toggle(on: boolean) {
    await updateSettings({ reminderEnabled: on });
    // Ask only now, on the user's own switch.
    if (on) setPermission(await requestNotificationPermission());
  }

  return (
    <>
      <div className="flex min-h-14 items-center justify-between gap-3 py-2">
        <div className="min-w-0 flex-1">
          <Label htmlFor="reminder-enabled" className="cursor-pointer text-body font-normal">
            Trainingsherinnering
          </Label>
          <p id="reminder-hint" className="text-caption text-muted">
            Let op: de herinnering verschijnt alleen als je de app opent, niet op de achtergrond.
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
