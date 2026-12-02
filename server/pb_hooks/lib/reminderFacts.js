// Reads, for one user, the facts the reminder rules need (TODO 9). Uses PocketBase globals
// ($app, DynamicModel, arrayOf) at call time, so it is not loadable in the Node tests; the
// rules themselves are (lib/reminderRules.js). Required inside the hook handlers (they run
// in their own JSVM scope, so top-level helpers of a .pb.js file are not visible there).
//
// Only the synced collections are read (`workouts`, `habits`, `habit_logs`, `body_weights`):
// rows carry the Dexie document in `data` plus the `deleted` tombstone column. Tombstones are
// skipped; archived habits too (as the app does).

// Newest first, bounded: the streak rule only needs weeks, a few thousand trainings is plenty.
const MAX_TRAININGS_READ = 3000;
// Weeks older than this cannot change the answer in practice (a streak that long is capped here).
const STREAK_LOOKBACK_DAYS = 730;

// Rows of `sql` as an array of `{ ...shape }`; `params` bound by name.
function queryRows(shape, sql, params) {
  const rows = arrayOf(new DynamicModel(shape));
  $app.db().newQuery(sql).bind(params).all(rows);
  return rows;
}

function parseData(text) {
  try {
    return JSON.parse(toString(text) || '{}') || {};
  } catch (_) {
    return {};
  }
}

// What the rules need to know about a user, read only for the kinds that are about to be
// decided (`needs` = candidate kinds). `day` = the local day of the subscription's device.
function readFacts(rules, userId, day, utcOffsets, needs) {
  // A failing query leaves that kind out (never due) so the other kinds, training included, still work.
  const safely = (kind, fn) => {
    try {
      fn();
    } catch (err) {
      $app.logger().error('push reminder: facts failed', 'kind', kind, 'error', String(err));
    }
  };
  const facts = { lastTrainedAt: null, openHabitsCount: 0, weighedThisWeek: false, streakWeeks: 0, trainedThisWeek: false };
  const want = (k) => needs.indexOf(k) !== -1;
  const notDeleted = '(deleted IS NULL OR deleted = FALSE)';
  if (want('training')) safely('training', () => {
    const rows = queryRows(
      { startedAt: '' },
      "SELECT COALESCE(json_extract(data, '$.startedAt'), '') AS startedAt FROM workouts WHERE user = {:user} AND " + notDeleted +
        " AND json_extract(data, '$.status') = 'completed' ORDER BY json_extract(data, '$.startedAt') DESC LIMIT 1",
      { user: userId },
    );
    facts.lastTrainedAt = rows.length > 0 ? rows[0].startedAt || null : null;
  });
  if (want('habits')) safely('habits', () => {
    const habits = queryRows({ data: '' }, 'SELECT data FROM habits WHERE user = {:user} AND ' + notDeleted, { user: userId })
      .map((r) => parseData(r.data))
      .filter((h) => !h.archived);
    const logs = queryRows(
      { data: '' },
      "SELECT data FROM habit_logs WHERE user = {:user} AND " + notDeleted + " AND json_extract(data, '$.date') = {:day}",
      { user: userId, day: day },
    ).map((r) => parseData(r.data));
    facts.openHabitsCount = rules.countOpenHabits(habits, logs, day);
  });
  if (want('weigh')) safely('weigh', () => {
    const range = rules.weekRange(day);
    const rows = queryRows(
      { date: '' },
      "SELECT COALESCE(json_extract(data, '$.date'), '') AS date FROM body_weights WHERE user = {:user} AND " + notDeleted +
        " AND json_extract(data, '$.date') >= {:start} AND json_extract(data, '$.date') < {:end} LIMIT 1",
      { user: userId, start: range.start, end: range.end },
    );
    facts.weighedThisWeek = rows.length > 0;
  });
  if (want('streak')) safely('streak', () => {
    const rows = queryRows(
      { startedAt: '' },
      "SELECT COALESCE(json_extract(data, '$.startedAt'), '') AS startedAt FROM workouts WHERE user = {:user} AND " + notDeleted +
        " AND json_extract(data, '$.status') = 'completed' AND json_extract(data, '$.startedAt') >= {:since} ORDER BY json_extract(data, '$.startedAt') DESC LIMIT " + MAX_TRAININGS_READ,
      { user: userId, since: new Date(Date.parse(day) - STREAK_LOOKBACK_DAYS * 86400000).toISOString() },
    );
    const f = rules.streakFacts(rows.map((r) => r.startedAt), day, utcOffsets);
    facts.streakWeeks = f.streakWeeks;
    facts.trainedThisWeek = f.trainedThisWeek;
  });
  return facts;
}

module.exports = { readFacts };
