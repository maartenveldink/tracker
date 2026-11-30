import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { useCompletedWorkoutsQuery } from '../hooks/useProgress';
import { useSchemasQuery } from '../hooks/useSchemas';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/db/index';
import { isHabitDone, isScheduledOn } from '@/features/habits/lib/schedule';
import { visibleSchemas } from '../lib/activeSchemas';
import { nextTraining } from '../lib/home';
import { reminderMessage, shouldRemind } from '../lib/reminders';
import { useSettingsState } from '@/hooks/useSettings';
import { toISODate } from '@/lib/dateUtils';
import { markRemindedToday, wasRemindedToday } from '@/lib/reminderStorage';
import { isPushReminderActive } from '@/lib/pushSubscription';
import { showLocalNotification } from '@/lib/localNotification';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

/**
 * In-app training reminder (item 4a): when the app is opened and `shouldRemind`
 * says it is due, shows this card and a local notification (if permitted, and not
 * when this device has the push reminder of 4b on), once per day. "Reminded today" is device-local, see
 * `lib/reminderStorage.ts`. Closing the card keeps it gone for today.
 */
export function ReminderCard() {
  const navigate = useNavigate();
  const { settings, loaded } = useSettingsState();
  const workoutsQ = useCompletedWorkoutsQuery();
  const schemasQ = useSchemasQuery();
  // Undefined while loading, so the habit count is never computed from an empty placeholder.
  const habitsQ = useLiveQuery(() => db.habits.filter(h => !h.deleted && !h.archived).toArray());
  const logsQ = useLiveQuery(() => db.habitLogs.filter(l => !l.deleted).toArray());
  // Day the card is open for; kept in state so it stays after "reminded today" is stored.
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [closedFor, setClosedFor] = useState<string | null>(null);

  const ready =
    loaded && workoutsQ !== undefined && schemasQ !== undefined && habitsQ !== undefined && logsQ !== undefined;
  // Re-read the clock when the app returns to the foreground (a PWA often stays open for days).
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') setNow(new Date());
    };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, []);

  const todayKey = toISODate(now);
  const closed = closedFor === todayKey;

  const info = useMemo(() => {
    if (!ready) return null;
    const habits = habitsQ;
    const logs = logsQ;
    const lastTrainedAt = workoutsQ.reduce<Date | null>(
      (best, w) => (!best || w.startedAt > best ? w.startedAt : best),
      null,
    );
    const valueByHabit = new Map(logs.filter(l => l.date === todayKey).map(l => [l.habitId, l.value]));
    const openHabitsCount = habits.filter(h => isScheduledOn(h.schedule, now) && !isHabitDone(h, valueByHabit.get(h.id))).length;
    const next = nextTraining(visibleSchemas(schemasQ), workoutsQ);
    const title = next ? (next.day?.name ?? next.schema.name) : null;
    return { lastTrainedAt, openHabitsCount, title };
  }, [ready, workoutsQ, schemasQ, habitsQ, logsQ, now, todayKey]);

  useEffect(() => {
    if (!info || openFor === todayKey) return;
    const due = shouldRemind({
      now,
      reminderDays: settings.reminderDays ?? [],
      reminderTime: settings.reminderTime ?? '',
      lastTrainedAt: info.lastTrainedAt,
      openHabitsCount: info.openHabitsCount,
      alreadyRemindedToday: !settings.reminderEnabled || wasRemindedToday(now),
    });
    if (!due) return;
    markRemindedToday(now);
    setOpenFor(todayKey);
    // With push on this device the server sends the notification; the card is enough here.
    if (!isPushReminderActive()) void showLocalNotification('Tracker', reminderMessage(info.title, info.openHabitsCount));
  }, [info, openFor, todayKey, now, settings.reminderEnabled, settings.reminderDays, settings.reminderTime]);

  // Hide again once a training was logged meanwhile.
  const trainedToday = info?.lastTrainedAt ? toISODate(info.lastTrainedAt) === todayKey : false;
  if (!info || !settings.reminderEnabled || openFor !== todayKey || closed || trainedToday) return null;

  return (
    <Card className="border-accent/50 bg-accent/5" data-testid="reminder-card">
      <CardContent className="p-4 flex flex-col gap-3">
        <p role="status" className="text-small font-semibold flex items-center gap-2">
          <Bell className="h-[18px] w-[18px] text-accent" aria-hidden="true" />
          {reminderMessage(info.title, info.openHabitsCount)}
        </p>
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" className="h-touch" onClick={() => navigate('/start')}>
            Start training
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-touch text-muted" onClick={() => setClosedFor(todayKey)}>
            Sluiten
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
