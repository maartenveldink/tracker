import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/db/index';
import { isHabitDone, isScheduledOn } from '@/features/habits/lib/schedule';
import { useSettingsState } from '@/hooks/useSettings';
import { toISODate } from '@/lib/dateUtils';
import { getLastRemindedByKind, markKindReminded } from '@/lib/reminderStorage';
import { isPushReminderActive } from '@/lib/pushSubscription';
import { showLocalNotification } from '@/lib/localNotification';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useCompletedWorkoutsQuery } from '../hooks/useProgress';
import { useExerciseLookup } from '../hooks/useExercises';
import {
  NEW_REMINDER_KINDS,
  WEIGH_MESSAGE,
  countOpenHabits,
  dueReminders,
  habitsMessage,
  hasWeightInWeek,
  reminderAction,
  streakFacts,
  streakMessage,
  type NewReminderKind,
  type ReminderFacts,
} from '../lib/reminderTypes';
import { weekReview, weekReviewSummary } from '../lib/weekReview';

/**
 * In-app reminders for the extra kinds (TODO 8: habits, weigh, streak, weekReview), the same
 * way `ReminderCard` does it for training: when the app is opened and `dueReminders` says a
 * kind is due, a card and (unless this device has push on) a local notification, once per kind
 * per day (device-local, `lib/reminderStorage.ts`). Texts hold counts only. A card disappears
 * once its reason is gone (weight logged, habits done, trained) or when closed.
 */
export function MoreRemindersCard() {
  const navigate = useNavigate();
  const { settings, loaded } = useSettingsState();
  const workoutsQ = useCompletedWorkoutsQuery();
  const { byId } = useExerciseLookup();
  const habitsQ = useLiveQuery(() => db.habits.filter(h => !h.deleted && !h.archived).toArray());
  const logsQ = useLiveQuery(() => db.habitLogs.filter(l => !l.deleted).toArray());
  const weightDatesQ = useLiveQuery(() => db.bodyWeights.filter(b => !b.deleted).toArray().then(r => r.map(b => b.date)));
  // Stable dependency: `settings` is a new object every render.
  const settingsKey = JSON.stringify(settings);
  const [openKinds, setOpenKinds] = useState<{ day: string; kinds: NewReminderKind[] }>({ day: '', kinds: [] });
  const [closed, setClosed] = useState<{ day: string; kinds: NewReminderKind[] }>({ day: '', kinds: [] });

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') setNow(new Date());
    };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, []);
  const todayKey = toISODate(now);

  const facts = useMemo<ReminderFacts | null>(() => {
    if (!loaded || !workoutsQ || !habitsQ || !logsQ || !weightDatesQ) return null;
    const valueByHabit = new Map(logsQ.filter(l => l.date === todayKey).map(l => [l.habitId, l.value]));
    const { streakWeeks, trainedThisWeek } = streakFacts(workoutsQ.map(w => w.startedAt), now);
    return {
      lastTrainedAt: workoutsQ.reduce<Date | null>((best, w) => (!best || w.startedAt > best ? w.startedAt : best), null),
      openHabitsCount: countOpenHabits(habitsQ, valueByHabit, h => isScheduledOn(h.schedule, now), isHabitDone),
      weighedThisWeek: hasWeightInWeek(weightDatesQ, now),
      streakWeeks,
      trainedThisWeek,
    };
  }, [loaded, workoutsQ, habitsQ, logsQ, weightDatesQ, now, todayKey]);

  const textFor = (kind: NewReminderKind, f: ReminderFacts): string => {
    switch (kind) {
      case 'habits':
        return habitsMessage(f.openHabitsCount);
      case 'weigh':
        return WEIGH_MESSAGE;
      case 'streak':
        return streakMessage(f.streakWeeks);
      case 'weekReview':
        return weekReviewSummary(
          weekReview({ workouts: workoutsQ ?? [], exercises: byId, formula: settings.oneRMFormula, now }),
        );
    }
  };

  // Newly due kinds: remember, notify (not when push covers it), open the card.
  useEffect(() => {
    if (!facts) return;
    const newly = dueReminders({ now, settings, lastRemindedOn: getLastRemindedByKind(), ...facts }).filter(
      (k): k is NewReminderKind => k !== 'training',
    );
    if (newly.length === 0) return;
    for (const kind of newly) {
      markKindReminded(kind, now);
      if (!isPushReminderActive()) void showLocalNotification('Tracker', textFor(kind, facts), `tracker-reminder-${kind}`);
    }
    setOpenKinds(prev => ({ day: todayKey, kinds: [...(prev.day === todayKey ? prev.kinds : []), ...newly] }));
    // textFor reads render-time values that `facts` already depends on.
  }, [facts, now, settingsKey, todayKey]);

  if (!facts || openKinds.day !== todayKey) return null;
  // Still relevant = due when "already reminded" is ignored.
  const stillDue = new Set(dueReminders({ now, settings, lastRemindedOn: {}, ...facts }));
  const visible = NEW_REMINDER_KINDS.filter(
    k => openKinds.kinds.includes(k) && stillDue.has(k) && !(closed.day === todayKey && closed.kinds.includes(k)),
  );
  if (visible.length === 0) return null;

  return (
    <>
      {visible.map(kind => {
        const action = reminderAction(kind);
        return (
          <Card key={kind} className="border-accent/50 bg-accent/5" data-testid={`reminder-card-${kind}`}>
            <CardContent className="p-4 flex flex-col gap-3">
              <p role="status" className="text-small font-semibold flex items-center gap-2">
                <Bell className="h-[18px] w-[18px] text-accent" aria-hidden="true" />
                {textFor(kind, facts)}
              </p>
              <div className="flex items-center gap-2">
                {action && (
                  <Button type="button" size="sm" className="h-touch" onClick={() => navigate(action.to)}>
                    {action.label}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-touch text-muted"
                  onClick={() =>
                    setClosed(prev => ({ day: todayKey, kinds: [...(prev.day === todayKey ? prev.kinds : []), kind] }))
                  }
                >
                  Sluiten
                </Button>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </>
  );
}
