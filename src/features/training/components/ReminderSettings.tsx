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

type KindPrefix = 'habits' | 'weigh' | 'streak' | 'weekReview';

interface KindBlockProps {
  prefix: KindPrefix;
  label: string;
  hint: string;
  /** Show a single-weekday picker. */
  withDay: boolean;
  onPermission: (p: NotifyPermission) => void;
}

/** One block per extra reminder kind (TODO 8): switch, optional weekday, fixed time. Fields: `<prefix>ReminderEnabled|Day|Time`. */
function KindBlock({ prefix, label, hint, withDay, onPermission }: KindBlockProps) {
  const settings = useSettings();
  const enabledKey = `${prefix}ReminderEnabled` as const;
  const dayKey = `${prefix === 'habits' ? 'weigh' : prefix}ReminderDay` as const; // habits has no day, `withDay` is false
  const timeKey = `${prefix}ReminderTime` as const;
  const enabled = settings[enabledKey] === true;
  const day = settings[dayKey] ?? 0;
  const time = settings[timeKey] ?? '';
  const id = `reminder-${prefix}`;

  async function toggle(on: boolean) {
    await updateSettings({ [enabledKey]: on });
    onPermission(on ? await requestNotificationPermission() : notificationPermission());
  }

  return (
    <div data-testid={`${id}-block`}>
      <div className="flex min-h-14 items-center justify-between gap-3 py-2">
        <div className="min-w-0 flex-1">
          <Label htmlFor={`${id}-enabled`} className="cursor-pointer text-body font-normal">
            {label}
          </Label>
          <p id={`${id}-hint`} className="text-caption text-muted">
            {hint}
          </p>
        </div>
        <Switch
          id={`${id}-enabled`}
          aria-describedby={`${id}-hint`}
          checked={enabled}
          onCheckedChange={(checked) => void toggle(checked)}
        />
      </div>
      {enabled && (
        <div className="space-y-3 pb-3">
          {withDay && (
            <div role="group" aria-label={`${label}: dag`}>
              <p className="text-body">Dag</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {WEEKDAYS.map((d) => (
                  <button
                    key={d.index}
                    type="button"
                    aria-pressed={day === d.index}
                    aria-label={d.long}
                    onClick={() => void updateSettings({ [dayKey]: d.index })}
                    className={cn(
                      'h-touch min-w-touch rounded-button border px-3 text-small font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      day === d.index ? 'border-accent bg-accent/15 text-text' : 'border-line-strong bg-bg text-muted',
                    )}
                  >
                    {d.short}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor={`${id}-time`} className="text-body font-normal">
              Tijd
            </Label>
            <Input
              id={`${id}-time`}
              type="time"
              value={time}
              onChange={(e) => {
                if (/^\d{2}:\d{2}$/.test(e.target.value)) void updateSettings({ [timeKey]: e.target.value });
              }}
              className="h-touch w-32 text-base"
            />
          </div>
        </div>
      )}
    </div>
  );
}

const PUSH_HINT: Record<PushState, string> = {
  on: 'Op dit apparaat komen herinneringen ook als de app dicht is (voor habits, wegen, reeks en weekoverzicht volgt dit nog). Er gaan geen gegevens mee in de pushmelding.',
  off: 'Herinneringen ook als de app dicht is (voor habits, wegen, reeks en weekoverzicht volgt dit nog). Er gaan geen gegevens mee in de pushmelding.',
  unsupported: 'Dit apparaat of deze browser ondersteunt geen pushmeldingen (op een iPhone alleen vanuit de app op het beginscherm).',
  unavailable: 'Pushmeldingen zijn niet beschikbaar op deze server.',
  offline: 'Pushmeldingen instellen kan alleen online en ingelogd.',
};

const ENABLE_ERROR: Partial<Record<EnableResult, string>> = {
  denied: 'Meldingen zijn geblokkeerd in je browser: sta ze toe en probeer het opnieuw.',
  failed: 'Aanzetten is mislukt. Probeer het later opnieuw.',
};

/** Settings rows for the reminders (training + habits/weigh/streak/weekReview): local (4a, see `lib/reminders.ts`) + push per device (4b). */
export function ReminderSettings() {
  const settings = useSettings();
  const [permission, setPermission] = useState<NotifyPermission>(() => notificationPermission());
  const enabled = settings.reminderEnabled === true;
  const anyEnabled =
    enabled ||
    settings.habitsReminderEnabled === true ||
    settings.weighReminderEnabled === true ||
    settings.streakReminderEnabled === true ||
    settings.weekReviewReminderEnabled === true;
  const days = settings.reminderDays ?? [];
  const hasBackend = backendConfigured();
  // null while checking.
  const [push, setPush] = useState<PushState | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);

  // Checked on open and again when the device comes back online.
  const [check, setCheck] = useState(0);
  useEffect(() => {
    if (!hasBackend || !anyEnabled) return;
    let alive = true;
    void getPushState().then((state) => {
      if (alive) setPush(state);
    });
    return () => {
      alive = false;
    };
  }, [hasBackend, anyEnabled, check]);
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
    else setPermission(notificationPermission());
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
        </div>
      )}

      <KindBlock
        prefix="habits"
        label="Habits invullen"
        hint="Elke dag op de vaste tijd, alleen als er nog habits open staan. In de melding staat alleen een aantal."
        withDay={false}
        onPermission={setPermission}
      />
      <KindBlock
        prefix="weigh"
        label="Wegen"
        hint="Eén keer per week, alleen als je die week nog geen gewicht hebt ingevuld."
        withDay
        onPermission={setPermission}
      />
      <KindBlock
        prefix="streak"
        label="Reeks in gevaar"
        hint="Alleen bij een reeks van minstens 2 weken en als je die week nog niet hebt getraind."
        withDay
        onPermission={setPermission}
      />
      <KindBlock
        prefix="weekReview"
        label="Weekoverzicht"
        hint="Eén keer per week een samenvatting van Jouw week. Standaard zondag 19:00."
        withDay
        onPermission={setPermission}
      />

      {anyEnabled && (
        <div className="space-y-3 py-3" data-testid="reminder-push-options">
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
