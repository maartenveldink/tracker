import { describe, expect, it } from 'vitest';
import { backupStatusLabel, parseBackupStatus } from './serverBackup';

describe('parseBackupStatus', () => {
  it('reads the ISO date', () => {
    expect(parseBackupStatus({ lastBackupAt: '2026-11-30T03:23:07.000Z' })?.toISOString()).toBe(
      '2026-11-30T03:23:07.000Z',
    );
  });
  it('is null for no backup or garbage', () => {
    expect(parseBackupStatus({ lastBackupAt: null })).toBeNull();
    expect(parseBackupStatus({ lastBackupAt: 'nope' })).toBeNull();
    expect(parseBackupStatus('x')).toBeNull();
    expect(parseBackupStatus(null)).toBeNull();
  });
});

describe('backupStatusLabel', () => {
  it('says when there is no backup yet', () => {
    expect(backupStatusLabel(null)).toBe('Nog geen server-back-up');
  });
  it('starts with the label for a date', () => {
    expect(backupStatusLabel(new Date('2026-11-30T03:23:07.000Z'))).toMatch(/^Laatste server-back-up: .*2026/);
  });
});
