import { describe, expect, it } from 'vitest';
import type { BodyWeightEntry, Exercise, Habit, HabitLog, TrainingSchema, Workout, WorkoutSet } from '../../../db';
import {
  FALLBACK_BODY,
  buildReminderNotification,
  buildReminderNotificationWithGrace,
  type BuildNotificationInput,
} from './reminderNotification';

// Friday 13 Nov 2026, 20:30 local (week of Monday 9 Nov). Weekday index 4.
const NOW = new Date(2026, 10, 13, 20, 30);

const set = (weight: number, reps: number): WorkoutSet =>
  ({ setNumber: 1, plannedReps: reps, weight, actualReps: reps, completed: true, skipped: false }) as WorkoutSet;
let n = 0;
const workout = (start: Date, extra: Partial<Workout> = {}): Workout =>
  ({
    id: `w${n++}`,
    startedAt: start,
    status: 'completed',
    schemaId: null,
    exercises: [{ exerciseId: 'bench', order: 0, sets: [set(60, 8)], notes: '' }],
    ...extra,
  }) as unknown as Workout;
const habit = (id: string, extra: Partial<Habit> = {}): Habit =>
  ({ id, name: `Geheim ${id}`, type: 'boolean', schedule: { kind: 'daily' }, order: 0, archived: false, ...extra }) as Habit;
const log = (habitId: string, date = '2026-11-13'): HabitLog => ({ id: `l-${habitId}`, habitId, date, value: 1 }) as HabitLog;
const weight = (date: string): BodyWeightEntry => ({ id: `b-${date}`, date, weightKg: 87.3 }) as BodyWeightEntry;
const exercises = [{ id: 'bench', name: 'Bankdrukken', primaryMuscles: ['chest'], secondaryMuscles: [] } as unknown as Exercise];
const schema = (extra: Partial<TrainingSchema> = {}): TrainingSchema =>
  ({ id: 's1', name: 'Push Pull', exercises: [], days: [{ id: 'd1', name: 'Push', order: 0, exercises: [] }], ...extra }) as unknown as TrainingSchema;

const allOff = {
  id: 1 as const,
  reminderEnabled: false,
  habitsReminderEnabled: false,
  weighReminderEnabled: false,
  streakReminderEnabled: false,
  weekReviewReminderEnabled: false,
};

function input(over: Partial<BuildNotificationInput> = {}): BuildNotificationInput {
  return {
    now: NOW,
    settings: allOff,
    workouts: [],
    exercises,
    schemas: [],
    habits: [],
    habitLogs: [],
    bodyWeights: [],
    lastRemindedOn: {},
    ...over,
  };
}

describe('buildReminderNotification', () => {
  it('falls back to the fixed text when nothing is due (all switches off, or no settings row)', () => {
    for (const settings of [allOff, undefined]) {
      const r = buildReminderNotification(input({ settings }));
      expect(r).toEqual({ title: 'Tracker', body: FALLBACK_BODY, path: '/', kinds: [] });
    }
    expect(FALLBACK_BODY).toBe('Er staat iets voor je klaar');
  });

  it('training: the next schema day plus open habits (counts only, never habit names)', () => {
    const r = buildReminderNotification(
      input({
        settings: { ...allOff, reminderEnabled: true, reminderDays: [4], reminderTime: '18:00' },
        schemas: [schema()],
        habits: [habit('a'), habit('b'), habit('c')],
        habitLogs: [log('c')],
      }),
    );
    expect(r.kinds).toEqual(['training']);
    expect(r.body).toBe('Vandaag: Push aan de beurt · 2 habits open');
    expect(r.body).not.toContain('Geheim');
    expect(r.path).toBe('/');
  });

  it('training without a schema says "tijd om te trainen"; not due when trained today', () => {
    const settings = { ...allOff, reminderEnabled: true, reminderDays: [4], reminderTime: '18:00' };
    expect(buildReminderNotification(input({ settings })).body).toBe('Vandaag: tijd om te trainen');
    const trained = buildReminderNotification(input({ settings, workouts: [workout(new Date(2026, 10, 13, 9))] }));
    expect(trained.body).toBe(FALLBACK_BODY);
  });

  it('habits: count of open habits today; tombstones, archived habits and other days ignored', () => {
    const r = buildReminderNotification(
      input({
        settings: { ...allOff, habitsReminderEnabled: true, habitsReminderTime: '20:00' },
        habits: [habit('a'), habit('b'), habit('c'), habit('d', { archived: true }), habit('e', { deleted: true } as Partial<Habit>)],
        habitLogs: [log('a', '2026-11-12'), { ...log('b'), deleted: true } as HabitLog],
      }),
    );
    expect(r.body).toBe('Nog 3 habits open vandaag');
  });

  it('weigh: fixed text without the weight, not when weighed this week', () => {
    const settings = { ...allOff, weighReminderEnabled: true, weighReminderDay: 4, weighReminderTime: '08:00' };
    const r = buildReminderNotification(input({ settings, bodyWeights: [weight('2026-11-06')] }));
    expect(r.body).toBe('Tijd om je gewicht in te vullen');
    expect(r.body).not.toContain('87');
    expect(buildReminderNotification(input({ settings, bodyWeights: [weight('2026-11-10')] })).body).toBe(FALLBACK_BODY);
  });

  it('streak: weeks in a row before this week, nothing trained this week', () => {
    const settings = { ...allOff, streakReminderEnabled: true, streakReminderDay: 4, streakReminderTime: '18:00' };
    const workouts = [workout(new Date(2026, 10, 3, 10)), workout(new Date(2026, 9, 27, 10)), workout(new Date(2026, 9, 20, 10))];
    const r = buildReminderNotification(input({ settings, workouts }));
    expect(r.body).toBe('Je reeks van 3 weken loopt gevaar: deze week nog niet getraind');
    // A deleted or still running workout does not count for the streak.
    const thin = buildReminderNotification(
      input({ settings, workouts: [workout(new Date(2026, 10, 3, 10)), workout(new Date(2026, 9, 27, 10), { deleted: true } as Partial<Workout>)] }),
    );
    expect(thin.body).toBe(FALLBACK_BODY);
  });

  it('weekReview: the weekReviewSummary line and a tap opens /week', () => {
    const settings = { ...allOff, weekReviewReminderEnabled: true, weekReviewReminderDay: 4, weekReviewReminderTime: '19:00' };
    const r = buildReminderNotification(input({ settings, workouts: [workout(new Date(2026, 10, 10, 10)), workout(new Date(2026, 10, 12, 10))] }));
    expect(r.kinds).toEqual(['weekReview']);
    expect(r.body).toMatch(/^Jouw week: 2 trainingen/);
    expect(r.body).not.toContain('Bankdrukken');
    expect(r.path).toBe('/week');
  });

  it('several due kinds: one notification, lead line by priority + "en N meer", tap follows the lead', () => {
    const settings = {
      ...allOff,
      habitsReminderEnabled: true,
      habitsReminderTime: '20:00',
      weighReminderEnabled: true,
      weighReminderDay: 4,
      weighReminderTime: '08:00',
      weekReviewReminderEnabled: true,
      weekReviewReminderDay: 4,
      weekReviewReminderTime: '19:00',
    };
    const r = buildReminderNotification(input({ settings, habits: [habit('a')] }));
    expect(r.kinds).toEqual(['habits', 'weigh', 'weekReview']);
    expect(r.body).toBe('Nog 1 habit open vandaag · en 2 meer');
    expect(r.path).toBe('/');
  });

  it('skips kinds this device already showed today (lastRemindedOn)', () => {
    const settings = { ...allOff, weighReminderEnabled: true, weighReminderDay: 4, habitsReminderEnabled: true };
    const r = buildReminderNotification(input({ settings, habits: [habit('a')], lastRemindedOn: { habits: '2026-11-13', weigh: '2026-11-12' } }));
    expect(r.kinds).toEqual(['weigh']);
    expect(r.body).toBe('Tijd om je gewicht in te vullen');
  });

  it('training + habits: the training line already counts the habits, so no "en 1 meer" for them', () => {
    const settings = { ...allOff, reminderEnabled: true, reminderDays: [4], reminderTime: '18:00', habitsReminderEnabled: true };
    const r = buildReminderNotification(input({ settings, habits: [habit('a'), habit('b')] }));
    expect(r.kinds).toEqual(['training', 'habits']);
    expect(r.body).toBe('Vandaag: tijd om te trainen · 2 habits open');
    const three = buildReminderNotification(input({ settings: { ...settings, weighReminderEnabled: true, weighReminderDay: 4 }, habits: [habit('a')] }));
    expect(three.body).toBe('Vandaag: tijd om te trainen · 1 habit open · en 1 meer');
  });
});

describe('buildReminderNotificationWithGrace', () => {
  const settings = { ...allOff, weighReminderEnabled: true, weighReminderDay: 4, weighReminderTime: '18:00' };
  it('a phone clock just behind the server still finds the due kind', () => {
    const now = new Date(2026, 10, 13, 17, 59, 58);
    expect(buildReminderNotification(input({ now, settings })).body).toBe(FALLBACK_BODY);
    expect(buildReminderNotificationWithGrace(input({ now, settings })).body).toBe('Tijd om je gewicht in te vullen');
  });
  it('does not reach further than the grace (still the fallback 10 minutes early)', () => {
    const now = new Date(2026, 10, 13, 17, 50);
    expect(buildReminderNotificationWithGrace(input({ now, settings })).body).toBe(FALLBACK_BODY);
  });
});
