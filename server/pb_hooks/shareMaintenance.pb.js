/// <reference path="../pb_data/types.d.ts" />

// Upkeep of the public share links (`shared_workouts`, SHARE-S1).
// Contract: docs/shared-workout-format.md, sections 3.3-3.6. The rules themselves are
// pure functions in lib/shareRules.js (tested in server/test/shareRules.test.js).
// Handlers run in their own JSVM scope, so the lib is required inside each handler.

// --- Create: validation + max 50 active links per user ----------------------------------
// Superusers (admin UI) skip these checks, like signup.pb.js. Everyone else gets a 400
// with a Dutch message. The owner is refused (not silently rewritten) when it is not the
// signed-in user; the create rule enforces the same.
onRecordCreateRequest((e) => {
  if (e.hasSuperuserAuth()) {
    return e.next();
  }
  const rules = require(`${__hooks}/lib/shareRules.js`);
  const authId = e.auth ? e.auth.id : '';
  if (!authId) {
    throw new BadRequestError('Log in om een link te maken.');
  }
  const now = Date.now();
  const record = e.record;
  const workoutId = record.getString('workoutId');

  let workout = null;
  if (rules.isValidWorkoutId(workoutId)) {
    try {
      const w = $app.findRecordById('workouts', workoutId);
      workout = { user: w.getString('user'), deleted: w.getBool('deleted') };
    } catch (_) {
      workout = null;
    }
  }

  const activeCount = $app.countRecords(
    'shared_workouts',
    $dbx.exp('owner = {:owner} AND expiresAt > {:now}', {
      owner: authId,
      now: rules.formatInstant(now),
    }),
  );

  const message = rules.createError({
    authId: authId,
    owner: record.getString('owner'),
    token: record.getString('token'),
    workoutId: workoutId,
    title: record.getString('title'),
    // A JSON field holds raw bytes; toString() is the JSVM helper for that.
    payloadRaw: toString(record.get('payload')),
    expiresAt: record.getString('expiresAt'),
    now: now,
    activeCount: activeCount,
    workout: workout,
  });
  if (message) {
    throw new BadRequestError(message);
  }
  return e.next();
}, 'shared_workouts');

// --- Cascade: a deleted workout takes its links with it --------------------------------
// A workout delete is a tombstone (`deleted = true`, row stays, see src/db/workoutTombstone.ts),
// so this runs on update; a real delete (admin UI) is covered too. The daily cron also
// sweeps orphans, so a cascade that failed here is repaired within a day. Only links with
// workoutId = record id AND owner = record.user are removed (cascadeQuery).
// Errors are logged and swallowed: the workout save has already succeeded and the sync
// must never fail because of the share links. e.next() is always called.
onRecordAfterUpdateSuccess((e) => {
  try {
    const rules = require(`${__hooks}/lib/shareRules.js`);
    if (rules.shouldCascadeOnUpdate(e.record.getBool('deleted'))) {
      const q = rules.cascadeQuery(e.record.id, e.record.getString('user'));
      if (q) {
        const links = $app.findRecordsByFilter('shared_workouts', q.filter, '', 0, 0, q.params);
        for (const link of links) {
          try {
            $app.delete(link);
          } catch (err) {
            $app.logger().error('share cascade: delete failed', 'link', link.id, 'error', String(err));
          }
        }
      }
    }
  } catch (err) {
    $app.logger().error('share cascade (update) failed', 'workout', e.record.id, 'error', String(err));
  }
  return e.next();
}, 'workouts');

onRecordAfterDeleteSuccess((e) => {
  try {
    const rules = require(`${__hooks}/lib/shareRules.js`);
    const q = rules.cascadeQuery(e.record.id, e.record.getString('user'));
    if (q) {
      const links = $app.findRecordsByFilter('shared_workouts', q.filter, '', 0, 0, q.params);
      for (const link of links) {
        try {
          $app.delete(link);
        } catch (err) {
          $app.logger().error('share cascade: delete failed', 'link', link.id, 'error', String(err));
        }
      }
    }
  } catch (err) {
    $app.logger().error('share cascade (delete) failed', 'workout', e.record.id, 'error', String(err));
  }
  return e.next();
}, 'workouts');

// --- Daily cleanup ----------------------------------------------------------------------
// 1. Removes links that expired more than a day ago (the page shows 410 until then, 404 after).
// 2. Removes orphans: links whose workout (same owner) is gone or a tombstone, in case a
//    cascade above failed.
// The page checks expiresAt itself, so a missed run only delays the cleanup.
// Superusers can run it by hand: POST /api/crons/shareCleanup.
cronAdd('shareCleanup', '17 3 * * *', () => {
  let removed = 0;
  let failed = 0;
  try {
    const rules = require(`${__hooks}/lib/shareRules.js`);
    const cutoff = rules.cleanupCutoff(Date.now());
    // Batches, so a big backlog never loads at once; deleted rows drop out of the next
    // query. Stops when a batch makes no progress (rows that keep failing to delete).
    for (let round = 0; round < 1000; round++) {
      const batch = $app.findRecordsByFilter(
        'shared_workouts',
        'expiresAt < {:cutoff}',
        'expiresAt',
        200,
        failed,
        { cutoff: cutoff },
      );
      if (batch.length === 0) break;
      for (const r of batch) {
        try {
          $app.delete(r);
          removed++;
        } catch (err) {
          failed++;
          $app.logger().error('share cleanup: delete failed', 'link', r.id, 'error', String(err));
        }
      }
    }

    const orphans = $app.findAllRecords('shared_workouts', $dbx.exp(rules.ORPHAN_SWEEP_SQL));
    for (const r of orphans) {
      try {
        $app.delete(r);
        removed++;
      } catch (err) {
        failed++;
        $app.logger().error('share cleanup: delete failed', 'link', r.id, 'error', String(err));
      }
    }
  } catch (err) {
    $app.logger().error('share cleanup failed', 'error', String(err));
  }
  if (removed > 0 || failed > 0) $app.logger().info('share cleanup', 'removed', removed, 'failed', failed);
});
