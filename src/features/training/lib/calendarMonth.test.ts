import { describe, expect, it } from 'vitest';
import type { Workout } from '../../../db';
import { monthStats, monthStatsText } from './calendarMonth';

const w = (iso: string): Workout => ({ startedAt: new Date(iso) }) as Workout;

describe('monthStats', () => {
  const nov = { year: 2026, month: 10 };

  it('counts trainings and distinct days in the month only', () => {
    const workouts = [
      w('2026-11-05T09:00:00'),
      w('2026-11-05T18:00:00'), // same day: one day, two trainings
      w('2026-11-07T12:00:00'),
      w('2026-10-31T23:30:00'), // other month
      w('2026-12-01T00:30:00'), // other month
    ];
    expect(monthStats(workouts, nov)).toEqual({ trainings: 3, days: 2 });
  });

  it('is zero for an empty month', () => {
    expect(monthStats([], nov)).toEqual({ trainings: 0, days: 0 });
  });
});

describe('monthStatsText', () => {
  it('uses singular and plural', () => {
    expect(monthStatsText({ trainings: 1, days: 1 }, 10)).toEqual({
      trainings: '1 training in november',
      days: '1 dag getraind',
    });
    expect(monthStatsText({ trainings: 3, days: 2 }, 0)).toEqual({
      trainings: '3 trainingen in januari',
      days: '2 dagen getraind',
    });
    expect(monthStatsText({ trainings: 0, days: 0 }, 5).trainings).toBe('0 trainingen in juni');
  });
});
