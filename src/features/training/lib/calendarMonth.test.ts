import { describe, expect, it } from 'vitest';
import type { Workout } from '../../../db';
import { monthStats, monthStatsText, monthWeekAverage, monthWeekAverageText } from './calendarMonth';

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

describe('monthWeekAverage', () => {
  const nov = { year: 2026, month: 10 };
  const many = (n: number, day = '2026-11-05') => Array.from({ length: n }, () => w(`${day}T09:00:00`));

  it('past month: trainings x 7 / days in month (30 days)', () => {
    // 13 x 7 / 30 = 3,03
    expect(monthWeekAverage(many(13), nov, new Date('2026-12-10T12:00:00'))).toBe(3);
    expect(monthWeekAverage(many(10), nov, new Date('2026-12-10T12:00:00'))).toBe(2.3);
  });

  it('uses the real month length (february, leap year)', () => {
    const feb = { year: 2028, month: 1 };
    const ws = Array.from({ length: 8 }, () => w('2028-02-10T09:00:00'));
    expect(monthWeekAverage(ws, feb, new Date('2028-03-05T12:00:00'))).toBe(1.9); // 56 / 29
  });

  it('current month: elapsed days up to and including today', () => {
    // 10 trainings over 20 elapsed days = 3,5
    expect(monthWeekAverage(many(10), nov, new Date('2026-11-20T08:00:00'))).toBe(3.5);
  });

  it('current month: at least 7 days, so the start of the month does not inflate it', () => {
    expect(monthWeekAverage(many(2), nov, new Date('2026-11-02T08:00:00'))).toBe(2);
  });

  it('is null for a future month and for zero trainings', () => {
    expect(monthWeekAverage(many(3, '2026-12-05'), { year: 2026, month: 11 }, new Date('2026-11-20T08:00:00'))).toBeNull();
    expect(monthWeekAverage([], nov, new Date('2026-12-10T12:00:00'))).toBeNull();
    expect(monthWeekAverage(many(3, '2026-10-05'), nov, new Date('2026-12-10T12:00:00'))).toBeNull();
  });
});

describe('monthWeekAverageText', () => {
  it('uses a Dutch decimal comma and the month name', () => {
    expect(monthWeekAverageText(2.3, 10)).toBe('gem. 2,3× per week in november');
    expect(monthWeekAverageText(3, 0)).toBe('gem. 3× per week in januari');
  });
});
