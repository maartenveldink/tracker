// Pure rules of the daily server backup (backup.pb.js): naming, retention and the
// last-backup date. CommonJS without Node or PocketBase globals, tested in Node by
// server/test/backupRules.test.js (loaded via server/test/loadHookLib.js).

var BACKUP_PREFIX = 'tracker_backup_';
var KEEP_BACKUPS = 14;
// tracker_backup_YYYYMMDD_HHMMSS.zip (UTC): lexicographic order = chronological order.
var BACKUP_RE = /^tracker_backup_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})\.zip$/;

function pad(n) {
  return n < 10 ? '0' + n : String(n);
}

/** File name of a backup made at `nowMs` (UTC, second precision). */
function backupName(nowMs) {
  var d = new Date(nowMs);
  return (
    BACKUP_PREFIX +
    d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) +
    '_' +
    pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) +
    '.zip'
  );
}

function isTrackerBackup(name) {
  return typeof name === 'string' && BACKUP_RE.test(name);
}

/** Names that may be deleted: our own backups beyond the newest `keep` (min. 1). Others are never touched. */
function backupsToDelete(names, keep) {
  var limit = Math.max(1, keep == null ? KEEP_BACKUPS : keep);
  var ours = (names || []).filter(isTrackerBackup).sort();
  return ours.length > limit ? ours.slice(0, ours.length - limit) : [];
}

/** ISO instant of the newest of our backups, or null. Metadata only. */
function lastBackupAt(names) {
  var ours = (names || []).filter(isTrackerBackup).sort();
  if (ours.length === 0) return null;
  var m = BACKUP_RE.exec(ours[ours.length - 1]);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])).toISOString();
}

module.exports = {
  KEEP_BACKUPS: KEEP_BACKUPS,
  backupName: backupName,
  isTrackerBackup: isTrackerBackup,
  backupsToDelete: backupsToDelete,
  lastBackupAt: lastBackupAt,
};
