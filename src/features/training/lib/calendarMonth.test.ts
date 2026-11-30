import { describe, expect, it } from 'vitest';
import type { Workout } from '../../../db';
import { yAxisScale, monthlyWeekAverages, periodAverage, monthStats, monthStatsText, monthWeekAverage, monthWeekAverageText } from './calendarMonth';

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

describe('monthlyWeekAverages', () => {
  const many = (n: number, day: string) => Array.from({ length: n }, () => w(`${day}T09:00:00`));

  it('returns `months` entries, oldest first, ending at the running month', () => {
    const rows = monthlyWeekAverages([], 3, new Date('2026-11-20T08:00:00'));
    expect(rows.map(r => [r.year, r.month])).toEqual([[2026, 8], [2026, 9], [2026, 10]]);
    expect(rows.map(r => r.label)).toEqual(['sep', 'okt', 'nov']);
  });

  it('crosses the year boundary', () => {
    const rows = monthlyWeekAverages([], 4, new Date('2026-02-10T08:00:00'));
    expect(rows.map(r => r.label)).toEqual(['nov', 'dec', 'jan', 'feb']);
    expect(rows.map(r => [r.year, r.month])).toEqual([[2025, 10], [2025, 11], [2026, 0], [2026, 1]]);
  });

  it('uses the monthWeekAverage definition per bar and marks only the running month partial', () => {
    const ws = [...many(10, '2026-10-05'), ...many(10, '2026-11-05')];
    const rows = monthlyWeekAverages(ws, 2, new Date('2026-11-20T08:00:00'));
    expect(rows[0]).toMatchObject({ average: 2.3, trainings: 10, partial: false }); // 70 / 31
    expect(rows[1]).toMatchObject({ average: 3.5, trainings: 10, partial: true }); // 70 / 20
  });

  it('shows months without training as 0', () => {
    const rows = monthlyWeekAverages(many(4, '2026-11-05'), 3, new Date('2026-11-30T08:00:00'));
    expect(rows.map(r => r.average)).toEqual([0, 0, 0.9]);
    expect(rows[0]!.trainings).toBe(0);
  });

  it('has no future months and ignores trainings outside the period', () => {
    const rows = monthlyWeekAverages(many(5, '2026-12-05'), 3, new Date('2026-11-20T08:00:00'));
    expect(rows).toHaveLength(3);
    expect(rows.every(r => r.average === 0)).toBe(true);
  });
});

describe('periodAverage', () => {
  it('averages the months that have data, partial month included, and is null without trainings', () => {
    expect(periodAverage([])).toBeNull();
    expect(
      periodAverage([
        { year: 2026, month: 9, label: 'okt', average: 2, trainings: 8, partial: false },
        { year: 2026, month: 10, label: 'nov', average: 3, trainings: 6, partial: true },
      ]),
    ).toBe(2.5);
    expect(
      periodAverage([
        { year: 2026, month: 8, label: 'sep', average: 0, trainings: 0, partial: false },
        { year: 2026, month: 9, label: 'okt', average: 2, trainings: 8, partial: false },
      ]),
    ).toBe(1);
  });
});

describe('yAxisScale', () => {
  it('gives headroom above the highest bar', () => {
    expect(yAxisScale([2.6, 3.0, 1.2]).max).toBe(4);
    expect(yAxisScale([2.6, 3.0]).ticks).toEqual([0, 1, 2, 3, 4]);
  });
  it('is at least 1 and uses 0,5 steps for small values', () => {
    expect(yAxisScale([]).max).toBe(1);
    expect(yAxisScale([0, 0]).ticks).toEqual([0, 0.5, 1]);
    expect(yAxisScale([1.5]).max).toBe(2);
    expect(yAxisScale([1.5]).ticks).toEqual([0, 0.5, 1, 1.5, 2]);
  });
  it('never clips the peak', () => {
    for (const v of [0.4, 1, 1.7, 2, 3, 5.2, 6, 9.9]) expect(yAxisScale([v]).max).toBeGreaterThan(v);
  });
});
