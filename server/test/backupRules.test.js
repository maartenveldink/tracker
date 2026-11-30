// Pure rules of the daily server backup: naming, retention and the last-backup date.
import { describe, expect, it } from 'vitest';
import { loadHookLib } from './loadHookLib.js';

const rules = loadHookLib('backupRules.js');

const NOW = Date.parse('2026-11-30T03:23:07.000Z');

describe('backupName', () => {
  it('is a UTC timestamp name that sorts chronologically', () => {
    expect(rules.backupName(NOW)).toBe('tracker_backup_20261130_032307.zip');
    expect(rules.backupName(NOW + 86400000) > rules.backupName(NOW)).toBe(true);
  });
  it('is recognised as ours', () => {
    expect(rules.isTrackerBackup(rules.backupName(NOW))).toBe(true);
  });
});

describe('isTrackerBackup', () => {
  it('rejects other files (manual or PocketBase auto backups, junk)', () => {
    expect(rules.isTrackerBackup('pb_backup_20261130.zip')).toBe(false);
    expect(rules.isTrackerBackup('@auto_pb_backup_x.zip')).toBe(false);
    expect(rules.isTrackerBackup('tracker_backup_20261130_032307.zip.tmp')).toBe(false);
    expect(rules.isTrackerBackup(null)).toBe(false);
  });
});

describe('backupsToDelete', () => {
  const names = n =>
    Array.from({ length: n }, (_, i) => rules.backupName(NOW - (n - 1 - i) * 86400000));

  it('keeps everything up to the limit', () => {
    expect(rules.backupsToDelete(names(14), 14)).toEqual([]);
    expect(rules.backupsToDelete([], 14)).toEqual([]);
  });
  it('deletes the oldest beyond the newest 14, whatever the input order', () => {
    const all = names(17);
    const shuffled = [...all].reverse();
    expect(rules.backupsToDelete(shuffled, 14).sort()).toEqual(all.slice(0, 3));
  });
  it('never touches files that are not ours', () => {
    const all = [...names(16), 'pb_backup_old.zip', 'notes.txt'];
    const del = rules.backupsToDelete(all, 14);
    expect(del).toHaveLength(2);
    expect(del.every(rules.isTrackerBackup)).toBe(true);
  });
  it('never deletes everything: keep is at least 1', () => {
    expect(rules.backupsToDelete(names(3), 0)).toHaveLength(2);
  });
});

describe('lastBackupAt', () => {
  it('is null without backups', () => {
    expect(rules.lastBackupAt([])).toBeNull();
    expect(rules.lastBackupAt(['pb_backup_x.zip'])).toBeNull();
  });
  it('is the newest backup as ISO instant', () => {
    const a = rules.backupName(NOW - 86400000);
    const b = rules.backupName(NOW);
    expect(rules.lastBackupAt([b, a, 'junk.zip'])).toBe('2026-11-30T03:23:07.000Z');
  });
});
