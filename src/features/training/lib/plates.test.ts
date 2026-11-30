import { describe, expect, it } from 'vitest';
import { DEFAULT_PLATES, formatPlates, normalizePlates, platesPerSide } from './plates';

const P = DEFAULT_PLATES;

describe('platesPerSide', () => {
  it('fills exactly with the fewest plates', () => {
    expect(platesPerSide(100, 20, P)).toMatchObject({ perSide: [25, 15], achievable: 100, exact: true });
    expect(platesPerSide(65, 20, P).perSide).toEqual([20, 2.5]);
    expect(platesPerSide(52.5, 20, P).perSide).toEqual([15, 1.25]);
  });

  it('target equal to the bar is a bare bar, exact', () => {
    expect(platesPerSide(20, 20, P)).toEqual({ perSide: [], achievable: 20, exact: true, belowBar: false });
  });

  it('below the bar weight and 0 give the bare bar', () => {
    expect(platesPerSide(15, 20, P)).toEqual({ perSide: [], achievable: 20, exact: false, belowBar: true });
    expect(platesPerSide(0, 20, P)).toMatchObject({ perSide: [], achievable: 20, exact: false, belowBar: true });
    expect(platesPerSide(0, 0, P)).toMatchObject({ perSide: [], exact: true, belowBar: false });
  });

  it('returns the nearest achievable weight when the target cannot be loaded', () => {
    // 61 kg: 20.5 per side, steps of 1.25 → 20 (60) is 1 off, 21.25 (62.5) is 1.5 off
    expect(platesPerSide(61, 20, P)).toMatchObject({ perSide: [20], achievable: 60, exact: false });
    expect(platesPerSide(62, 20, P)).toMatchObject({ achievable: 62.5, exact: false });
  });

  it('prefers the lighter weight on a tie', () => {
    // 21.25 kg total over bar → 0.625 per side, halfway between 0 and 1.25
    expect(platesPerSide(21.25, 20, P)).toMatchObject({ perSide: [], achievable: 20, exact: false });
  });

  it('finds combinations greedy would miss', () => {
    // 30 per side with 20 and 15 only: greedy 20 + ... fails, 15 + 15 works
    expect(platesPerSide(80, 20, [20, 15])).toMatchObject({ perSide: [15, 15], achievable: 80, exact: true });
  });

  it('works with a custom bar and a limited plate set', () => {
    expect(platesPerSide(60, 15, [10, 5])).toMatchObject({ perSide: [10, 10], achievable: 55 });
    expect(platesPerSide(60, 15, [10, 5]).exact).toBe(false);
  });

  it('copes with no usable plates and garbage input', () => {
    expect(platesPerSide(100, 20, [])).toMatchObject({ perSide: [], achievable: 20, exact: false });
    expect(platesPerSide(NaN, 20, P)).toMatchObject({ perSide: [], belowBar: true });
    expect(platesPerSide(120, 20, [0, -5, NaN, 25, 25])).toMatchObject({ perSide: [25, 25], exact: true });
  });

  it('does not blow up on an absurd weight', () => {
    const r = platesPerSide(1e9, 20, P);
    expect(r.exact).toBe(false);
    expect(r.achievable).toBeGreaterThan(1000);
  });
});

describe('formatPlates / normalizePlates', () => {
  it('formats with Dutch decimals', () => {
    expect(formatPlates([20, 10, 2.5])).toBe('20 + 10 + 2,5');
    expect(formatPlates([])).toBe('geen schijven');
  });
  it('normalizes', () => {
    expect(normalizePlates([5, 20, 5, -1])).toEqual([20, 5]);
    expect(normalizePlates([])).toEqual([...P]);
    expect(normalizePlates(undefined)).toEqual([...P]);
  });
});
