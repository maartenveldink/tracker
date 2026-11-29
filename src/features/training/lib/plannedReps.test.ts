import { describe, expect, it } from 'vitest';
import type { WorkoutSet } from '../../../db/index';
import { formatPlannedWeight, formatRepRange, plannedSetTarget, setGoalText, setGoalWeightText } from './plannedReps';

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

describe('formatPlannedWeight / setGoalWeightText', () => {
  it('formats the planned weight with a decimal comma', () => {
    expect(formatPlannedWeight(60)).toBe('60 kg');
    expect(formatPlannedWeight(22.5)).toBe('22,5 kg');
    expect(setGoalWeightText(set({ plannedWeight: 60 }))).toBe('Doel 60 kg');
  });
  it('is null without weight and for bodyweight (0)', () => {
    expect(formatPlannedWeight(0)).toBeNull();
    expect(formatPlannedWeight(null)).toBeNull();
    expect(formatPlannedWeight(undefined)).toBeNull();
    expect(setGoalWeightText(set())).toBeNull();
    expect(setGoalWeightText(set({ plannedWeight: 0 }))).toBeNull();
    expect(setGoalWeightText(undefined)).toBeNull();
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
