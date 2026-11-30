import { describe, expect, it } from 'vitest';
import { countUnsyncedRows, logoutRisk } from './logoutRisk';

describe('countUnsyncedRows', () => {
  it('counts dirty rows, not clean or default library rows', () => {
    expect(
      countUnsyncedRows([
        { dirty: 1 },
        { dirty: 1 },
        { dirty: 0 },
        { dirty: 1, isDefault: true },
        {},
      ]),
    ).toBe(2);
    expect(countUnsyncedRows([])).toBe(0);
  });
});

describe('logoutRisk', () => {
  it('no warning when everything is synced and the session works', () => {
    expect(logoutRisk(0, 'synced')).toEqual({ warn: false, message: null });
    expect(logoutRisk(0, 'offline')).toEqual({ warn: false, message: null });
  });
  it('warns with the count when changes are not synced yet', () => {
    const one = logoutRisk(1, 'synced');
    expect(one.warn).toBe(true);
    expect(one.message).toMatch(/1 wijziging /);
    const many = logoutRisk(5, 'offline');
    expect(many.warn).toBe(true);
    expect(many.message).toMatch(/5 wijzigingen/);
  });
  it('warns when the session expired, and advises to log in again first', () => {
    const r = logoutRisk(0, 'session-expired');
    expect(r.warn).toBe(true);
    expect(r.message).toMatch(/sessie is verlopen/i);
    const both = logoutRisk(3, 'session-expired');
    expect(both.message).toMatch(/3 wijzigingen/);
    expect(both.message).toMatch(/opnieuw in/i);
  });
});
