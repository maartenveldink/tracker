import { describe, expect, it } from 'vitest';
import type { Workout } from '../../../db/index';
import { averageText, currentConsistency, streakText, trainingConsistency } from './consistency';

/** Local-time date (month 1-based). */
const d = (y: number, m: number, day: number, h = 12) => new Date(y, m - 1, day, h);

function workout(startedAt: Date, p: Partial<Workout> = {}): Workout {
  return {
    id: Math.random().toString(36),
    schemaId: null,
    schemaName: null,
    schemaDayId: null,
    schemaDayName: null,
    status: 'completed',
    startedAt,
    pausedAt: null,
    totalPausedMs: 0,
    completedAt: startedAt,
    notes: '',
    exercises: [],
    ...p,
  } as Workout;
}

// Wednesday 25 Nov 2026 (ISO week 48).
const NOW = d(2026, 11, 25);

describe('trainingConsistency: streak', () => {
  it('is schema-independent: two schemas and a free training in consecutive weeks form one streak', () => {
    const ws = [
      workout(d(2026, 11, 23), { schemaId: 'a', schemaName: 'Push' }), // W48
      workout(d(2026, 11, 18), { schemaId: 'b', schemaName: 'Pull' }), // W47
      workout(d(2026, 11, 11)), // W46, free training
      workout(d(2026, 11, 4), { schemaId: 'a', schemaName: 'Push' }), // W45
    ];
    expect(trainingConsistency(ws, NOW, NOW).streakWeeks).toBe(4);
  });

  it('ignores trainings that are not completed or deleted', () => {
    const ws = [
      workout(d(2026, 11, 23)),
      workout(d(2026, 11, 18), { status: 'active' }),
      workout(d(2026, 11, 11)),
      workout(d(2026, 11, 4), { deleted: true }),
    ];
    expect(trainingConsistency(ws, NOW, NOW).streakWeeks).toBe(1);
  });

  it('tolerates a running week without a training yet', () => {
    const ws = [workout(d(2026, 11, 18)), workout(d(2026, 11, 11))];
    expect(trainingConsistency(ws, NOW, NOW).streakWeeks).toBe(2);
  });

  it('does not tolerate an empty week that is already over', () => {
    const ws = [workout(d(2026, 11, 11)), workout(d(2026, 11, 4))];
    // asOf in W47 (no training), now in W48: W47 is over, so the streak is broken.
    expect(trainingConsistency(ws, d(2026, 11, 20), NOW).streakWeeks).toBe(0);
  });

  it('counts from asOf, not from today: an old training keeps the streak it had then', () => {
    const ws = [0, 7, 14, 21, 28, 35].map(n => workout(new Date(d(2026, 10, 30).getTime() - n * 86_400_000)));
    // Six consecutive weeks ending 30 Oct; nothing since. Today (25 Nov) the streak is 0.
    expect(trainingConsistency(ws, NOW, NOW).streakWeeks).toBe(0);
    expect(trainingConsistency(ws, d(2026, 10, 30, 13), NOW).streakWeeks).toBe(6);
  });

  it('ignores trainings after asOf', () => {
    const ws = [workout(d(2026, 11, 23)), workout(d(2026, 11, 4))];
    expect(trainingConsistency(ws, d(2026, 11, 4, 13), NOW).streakWeeks).toBe(1);
  });

  it('crosses the year boundary into a 53-week year (2026 W52, W53, 2027 W1)', () => {
    const now = d(2027, 1, 5); // Tue, W1 of 2027
    const ws = [workout(d(2027, 1, 4)), workout(d(2026, 12, 29)), workout(d(2026, 12, 22)), workout(d(2026, 12, 15))];
    expect(trainingConsistency(ws, now, now).streakWeeks).toBe(4);
  });

  it('a gap of one week resets the streak even with many trainings', () => {
    const ws = [
      ...[23, 24, 25].map(day => workout(d(2026, 11, day))), // W48
      ...[16, 17, 19].map(day => workout(d(2026, 11, day))), // W47
      // W46 empty
      ...[2, 3, 5].map(day => workout(d(2026, 11, day))), // W45
    ];
    const c = trainingConsistency(ws, NOW, NOW);
    expect(c.streakWeeks).toBe(2);
    // First training 23 days ago -> 4 weeks; 9 / 4 = 2.25.
    expect(c).toMatchObject({ avgPerWeek: 2.3, windowWeeks: 4 });
  });
});

describe('trainingConsistency: average per week', () => {
  it('averages over the last 8 weeks (56 days) up to asOf', () => {
    // 3 trainings a week for 10 weeks; only the last 56 days count -> 24 / 8.
    const ws: Workout[] = [];
    for (let i = 0; i < 70; i += 7) {
      for (const off of [0, 2, 4]) ws.push(workout(new Date(NOW.getTime() - (i + off) * 86_400_000)));
    }
    expect(trainingConsistency(ws, NOW, NOW)).toMatchObject({ avgPerWeek: 3, windowWeeks: 8 });
  });

  it('rounds to one decimal', () => {
    const ws = Array.from({ length: 25 }, (_, i) => workout(new Date(NOW.getTime() - i * 2 * 86_400_000)));
    // 25 trainings every 2 days span 48 days; 25 / 7 weeks = 3.57.
    expect(trainingConsistency(ws, NOW, NOW)).toMatchObject({ avgPerWeek: 3.6, windowWeeks: 7 });
  });

  it('divides a short history by the weeks since the first training (at least 1)', () => {
    expect(trainingConsistency([workout(NOW)], NOW, NOW)).toEqual({ streakWeeks: 1, avgPerWeek: 1, windowWeeks: 1 });
    const ws = [workout(d(2026, 11, 25)), workout(d(2026, 11, 22)), workout(d(2026, 11, 20)), workout(d(2026, 11, 15))];
    // First training 10 days ago -> 2 weeks.
    expect(trainingConsistency(ws, NOW, NOW)).toMatchObject({ avgPerWeek: 2, windowWeeks: 2 });
  });

  it('is all zero without trainings', () => {
    expect(trainingConsistency([], NOW, NOW)).toEqual({ streakWeeks: 0, avgPerWeek: 0, windowWeeks: 0 });
  });
});

describe('currentConsistency (Home)', () => {
  it('counts a training that starts a little after now (clock skew)', () => {
    const ws = [workout(new Date(NOW.getTime() + 60_000)), workout(d(2026, 11, 18))];
    expect(trainingConsistency(ws, NOW, NOW).streakWeeks).toBe(1);
    expect(currentConsistency(ws, NOW)).toMatchObject({ streakWeeks: 2, avgPerWeek: 1 });
  });

  it('equals trainingConsistency at now otherwise', () => {
    const ws = [workout(d(2026, 11, 18)), workout(d(2026, 11, 11))];
    expect(currentConsistency(ws, NOW)).toEqual(trainingConsistency(ws, NOW, NOW));
  });
});

describe('texts', () => {
  it('uses singular/plural and a Dutch decimal comma', () => {
    expect(streakText(1)).toBe('1 week op rij');
    expect(streakText(12)).toBe('12 weken op rij');
    expect(averageText({ avgPerWeek: 3.2, windowWeeks: 8 })).toBe('gem. 3,2× per week (laatste 8 weken)');
    expect(averageText({ avgPerWeek: 2, windowWeeks: 1 })).toBe('gem. 2× per week (laatste week)');
  });
});
