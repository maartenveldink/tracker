/// <reference path="../pb_data/types.d.ts" />

// Daily database backup. PocketBase writes the zip to <PB_DATA_DIR>/backups, so to /data
// (the only persistent path); no extra location needed. Pure rules (naming, keep the
// newest 14, last date) are in lib/backupRules.js (tested in server/test/backupRules.test.js).
// Handlers run in their own JSVM scope, so the lib is required inside each handler.

// Cron: 03:23 (server time, UTC in the container). A failure is only logged, the app
// keeps running; the retention step runs only after a successful backup, so a failing
// backup never eats the existing ones. Idempotent: a restart schedules the same job
// (same id).
// Superusers can run it by hand: POST /api/crons/trackerBackup.
cronAdd('trackerBackup', '23 3 * * *', () => {
  try {
    const rules = require(`${__hooks}/lib/backupRules.js`);
    const name = rules.backupName(Date.now());
    $app.createBackup(new Context(), name);
    $app.logger().info('backup created', 'name', name);

    const fsys = $app.newBackupsFilesystem();
    try {
      const names = fsys.list('').map((o) => o.key);
      for (const old of rules.backupsToDelete(names, rules.KEEP_BACKUPS)) {
        try {
          fsys.delete(old);
        } catch (err) {
          $app.logger().error('backup prune: delete failed', 'name', old, 'error', String(err));
        }
      }
    } finally {
      fsys.close();
    }
  } catch (err) {
    $app.logger().error('backup failed', 'error', String(err));
  }
});

// Read-only status for the app (Instellingen > Gegevens): only the time of the newest
// backup, no file names or contents. Needs a signed-in user; no public route.
routerAdd('GET', '/api/tracker/backup-status', (e) => {
  let at = null;
  try {
    const rules = require(`${__hooks}/lib/backupRules.js`);
    const fsys = $app.newBackupsFilesystem();
    try {
      at = rules.lastBackupAt(fsys.list('').map((o) => o.key));
    } finally {
      fsys.close();
    }
  } catch (err) {
    $app.logger().error('backup status failed', 'error', String(err));
  }
  return e.json(200, { lastBackupAt: at });
}, $apis.requireAuth());
