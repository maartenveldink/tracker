/**
 * Text of the push notification (TODO 10). The server sends a push WITHOUT payload when at
 * least one reminder kind is due (TODO 9); the service worker (`src/sw/pushSw.ts`) reads the
 * local IndexedDB and calls `buildReminderNotification` to say what is due, with the same
 * rules the app uses (`dueReminders`, item 8) and the same texts as the in-app cards.
 *
 * Pure on purpose: no React, DOM, Dexie, storage or `Date.now()`; everything comes in as
 * parameters, so it is unit-tested in Node and bundled into the service worker.
 * Texts hold counts only (and the schema day name for training): no weights, no habit or
 * exercise names, safe for a lock screen.
 */
import type { AppSettings, BodyWeightEntry, Exercise, Habit, HabitLog, TrainingSchema, Workout } from '../../../db/index';
import { isHabitDone, isScheduledOn } from '../../habits/lib/schedule';
import { visibleSchemas } from './activeSchemas';
import { nextTraining } from './home';
import { reminderMessage } from './reminders';
import {
  WEIGH_MESSAGE,
  countOpenHabits,
  dueReminders,
  habitsMessage,
  hasWeightInWeek,
  localDayKey,
  streakFacts,
  streakMessage,
  type ReminderFacts,
  type ReminderKind,
} from './reminderTypes';
import { weekReview, weekReviewSummary } from './weekReview';

export const NOTIFICATION_TITLE = 'Tracker';
/** Shown when the database cannot be read or nothing is due locally: a push must always show something. */
export const FALLBACK_BODY = 'Er staat iets voor je klaar';
/** Same tag as the local reminder (`lib/localNotification.ts`), so a push and a local notification replace each other. */
export const NOTIFICATION_TAG = 'tracker-reminder';

/** Which kind leads when several are due (the rest is summarised as "en N meer"). */
export const KIND_PRIORITY: readonly ReminderKind[] = ['training', 'streak', 'habits', 'weigh', 'weekReview'];

export interface ReminderNotification {
  title: string;
  body: string;
  /** App route a tap opens, relative to the app root: `/week` for the week review, else `/`. */
  path: string;
  /** Kinds this notification covers (empty for the fallback), lead kind first. */
  kinds: ReminderKind[];
}

export function fallbackNotification(): ReminderNotification {
  return { title: NOTIFICATION_TITLE, body: FALLBACK_BODY, path: '/', kinds: [] };
}

/** Raw rows as stored in IndexedDB (tombstones, archived habits and running workouts are filtered here). */
export interface ReminderData {
  settings: (Partial<AppSettings> & Pick<AppSettings, 'id'>) | undefined;
  workouts: readonly Workout[];
  exercises: readonly Exercise[];
  schemas: readonly TrainingSchema[];
  habits: readonly Habit[];
  habitLogs: readonly HabitLog[];
  bodyWeights: readonly BodyWeightEntry[];
}

export interface BuildNotificationInput extends ReminderData {
  now: Date;
  /** Local YYYY-MM-DD per kind of the last notification this service worker showed (see `src/sw/pushSw.ts`). */
  lastRemindedOn: Partial<Record<ReminderKind, string | null>>;
}

/** One line per kind; `training` needs the next schema day, `weekReview` the week summary. */
function kindText(kind: ReminderKind, facts: ReminderFacts, ctx: { trainingTitle: () => string | null; weekLine: () => string }): string {
  switch (kind) {
    case 'training':
      return reminderMessage(ctx.trainingTitle(), facts.openHabitsCount);
    case 'habits':
      return habitsMessage(facts.openHabitsCount);
    case 'weigh':
      return WEIGH_MESSAGE;
    case 'streak':
      return streakMessage(facts.streakWeeks);
    case 'weekReview':
      return ctx.weekLine();
  }
}

/** Facts for `dueReminders` from the raw rows, the same way the Home cards derive them. */
export function reminderFacts(data: ReminderData, now: Date): { facts: ReminderFacts; completed: Workout[] } {
  const completed = data.workouts
    .filter(w => w.status === 'completed' && !w.deleted && w.startedAt instanceof Date)
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  const today = localDayKey(now);
  const habits = data.habits.filter(h => !h.deleted && !h.archived);
  const valueByHabit = new Map(data.habitLogs.filter(l => !l.deleted && l.date === today).map(l => [l.habitId, l.value]));
  const { streakWeeks, trainedThisWeek } = streakFacts(completed.map(w => w.startedAt), now);
  const last = completed[completed.length - 1];
  return {
    completed,
    facts: {
      lastTrainedAt: last ? last.startedAt : null,
      openHabitsCount: countOpenHabits(habits, valueByHabit, h => isScheduledOn(h.schedule, now), isHabitDone),
      weighedThisWeek: hasWeightInWeek(data.bodyWeights.filter(b => !b.deleted).map(b => b.date), now),
      streakWeeks,
      trainedThisWeek,
    },
  };
}

/**
 * The notification for a push at `now`: the due kinds per `dueReminders`, the lead line (by
 * `KIND_PRIORITY`) plus "en N meer" when more are due. Nothing due (local data older or newer
 * than the server's, or already shown today) = `fallbackNotification()`.
 */
export function buildReminderNotification(input: BuildNotificationInput): ReminderNotification {
  const { now } = input;
  const settings = input.settings ?? { id: 1 };
  const { facts, completed } = reminderFacts(input, now);
  const due = dueReminders({ now, settings, lastRemindedOn: input.lastRemindedOn, ...facts });
  if (due.length === 0) return fallbackNotification();
  const kinds = KIND_PRIORITY.filter(k => due.includes(k));
  const lead = kinds[0]!;
  const body = kindText(lead, facts, {
    trainingTitle: () => {
      const schemas = visibleSchemas(input.schemas.filter(s => !s.deleted));
      const next = nextTraining(schemas, completed);
      return next ? (next.day?.name ?? next.schema.name) : null;
    },
    weekLine: () =>
      weekReviewSummary(
        weekReview({
          workouts: completed,
          exercises: new Map(input.exercises.map(e => [e.id, e])),
          formula: settings.oneRMFormula ?? 'epley',
          now,
        }),
      ),
  });
  // The training line already names the open habits, so habits is not counted again in "en N meer".
  const more = kinds.filter(k => k !== lead && !(lead === 'training' && k === 'habits')).length;
  return {
    title: NOTIFICATION_TITLE,
    body: more > 0 ? `${body} · en ${more} meer` : body,
    path: lead === 'weekReview' ? '/week' : '/',
    kinds,
  };
}

/**
 * The server pushes in the cron run of the chosen minute; a phone clock a few seconds behind
 * would then see nothing due yet. When nothing is due at `now`, look again `graceMs` later.
 */
export const CLOCK_GRACE_MS = 2 * 60_000;

export function buildReminderNotificationWithGrace(input: BuildNotificationInput, graceMs = CLOCK_GRACE_MS): ReminderNotification {
  const first = buildReminderNotification(input);
  if (first.kinds.length > 0) return first;
  return buildReminderNotification({ ...input, now: new Date(input.now.getTime() + graceMs) });
}
