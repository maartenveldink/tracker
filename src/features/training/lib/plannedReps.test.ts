import { describe, expect, it } from 'vitest';
import type { WorkoutSet } from '../../../db/index';
import { formatRepRange, plannedSetTarget, plannedSummary, setGoalText } from './plannedReps';

const set = (over: Partial<WorkoutSet> = {}): WorkoutSet => ({
  exerciseId: 'e',
  setNumber: 1,
  plannedReps: 8,
  actualReps: null,
  weight: null,
  completed: false,
  skipped: false,
  ...over,
});

describe('formatRepRange', () => {
  it('uses an en-dash for a range and a plain number otherwise', () => {
    expect(formatRepRange(8, 12)).toBe('8–12');
    expect(formatRepRange(10, undefined)).toBe('10');
    expect(formatRepRange(10, 10)).toBe('10');
    expect(formatRepRange(10, 8)).toBe('10');
  });
});

describe('plannedSummary', () => {
  it('shows sets × range and the planned weight', () => {
    const sets = [1, 2, 3].map(n => set({ setNumber: n, plannedReps: 8, plannedRepsMax: 12, plannedWeight: 60 }));
    expect(plannedSummary(sets)).toBe('3 × 8–12 · 60 kg');
  });
  it('fixed reps, no weight, decimal weight', () => {
    expect(plannedSummary([set({ plannedReps: 10 }), set({ plannedReps: 10 })])).toBe('2 × 10');
    expect(plannedSummary([set({ plannedWeight: 22.5 })])).toBe('1 × 8 · 22,5 kg');
  });
  it('counts a unilateral left/right pair once', () => {
    const sets = [1, 2, 3].flatMap(n => [
      set({ setNumber: n * 2 - 1, side: 'left', plannedRepsMax: 12 }),
      set({ setNumber: n * 2, side: 'right', plannedRepsMax: 12 }),
    ]);
    expect(plannedSummary(sets)).toBe('3 × 8–12');
  });
  it('is null without a plan (free workout) and ignores unplanned sets', () => {
    expect(plannedSummary([set({ plannedReps: null })])).toBeNull();
    expect(plannedSummary([])).toBeNull();
    expect(plannedSummary([set(), set({ plannedReps: null })])).toBe('1 × 8');
  });
  it('takes the range of the first planned set when ranges differ', () => {
    expect(plannedSummary([set({ plannedReps: 6 }), set({ plannedReps: 8, plannedRepsMax: 12 })])).toBe('2 × 6');
  });
});

describe('setGoalText / plannedSetTarget', () => {
  it('formats the opened set target', () => {
    expect(setGoalText(set({ plannedRepsMax: 12 }))).toBe('Doel 8–12');
    expect(setGoalText(set({ plannedReps: null }))).toBeNull();
    expect(setGoalText(undefined)).toBeNull();
    expect(plannedSetTarget(set({ plannedReps: 5 }))).toBe('5');
  });
});
