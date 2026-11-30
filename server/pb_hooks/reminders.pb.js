/// <reference path="../pb_data/types.d.ts" />

// Training reminder via Web Push (TODO 4b, docs/plan.web-push.md).
//
// Payload-less push: the request has no body, so nothing about the user or the training
// travels; the service worker (public/push-sw.js) shows the fixed text "Tijd om te
// trainen". Only the VAPID JWT is signed (ES256 in plain JS, lib/webPush.js). The rule
// when a push is due mirrors the app (lib/reminderRules.js).
//
// Off without keys: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY (secrets, set on the admin page,
// never in the repo; see server/README.md). Missing or mismatched keys = config returns
// no key (the app shows push as unavailable), subscribe is refused and the cron does
// nothing. VAPID_SUBJECT (optional) = contact for the push services, default the
// public URL (TRACKER_PUBLIC_URL or the production URL).
// Handlers run in their own JSVM scope, so libs are required inside each handler.

// --- Config: the public key the browser subscribes with (null = push unavailable) ---------
routerAdd('GET', '/api/tracker/push/config', (e) => {
  const wp = require(`${__hooks}/lib/webPush.js`);
  const keys = wp.parseVapidKeys($os.getenv('VAPID_PUBLIC_KEY'), $os.getenv('VAPID_PRIVATE_KEY'));
  return e.json(200, { publicKey: keys ? keys.publicKey : null });
}, $apis.requireAuth('users'));

// --- Subscribe / refresh -----------------------------------------------------------------
// Body: { endpoint, utcOffsets, remindedToday? }. `remindedToday` = this device already showed
// today's reminder (card / local notification), so no push follows today.
// Upsert on the endpoint: a browser has one subscription, so an endpoint that belonged to
// another account (someone else signed in on this browser) moves to the signed-in user and
// its "reminded today" is reset. This relies on the endpoint being secret (a capability
// URL only the browser and the push service know).
routerAdd('POST', '/api/tracker/push/subscribe', (e) => {
  const wp = require(`${__hooks}/lib/webPush.js`);
  const rules = require(`${__hooks}/lib/reminderRules.js`);
  if (!wp.parseVapidKeys($os.getenv('VAPID_PUBLIC_KEY'), $os.getenv('VAPID_PRIVATE_KEY'))) {
    throw new ApiError(503, 'Pushmeldingen staan uit op deze server.');
  }
  const body = e.requestInfo().body || {};
  const endpoint = body.endpoint;
  if (!rules.isAllowedPushEndpoint(endpoint)) {
    throw new BadRequestError('Onbekende pushdienst.');
  }
  const offsets = rules.normalizeOffsets(body.utcOffsets);
  if (!offsets) {
    throw new BadRequestError('Ongeldige tijdzone-gegevens.');
  }
  const userId = e.auth.id;

  let record = null;
  try {
    record = $app.findFirstRecordByData('push_subscriptions', 'endpoint', endpoint);
  } catch (_) {
    record = null;
  }
  if (!record) {
    const count = $app.countRecords('push_subscriptions', $dbx.hashExp({ user: userId }));
    if (count >= rules.MAX_SUBSCRIPTIONS_PER_USER) {
      throw new BadRequestError('Te veel apparaten met pushmeldingen. Zet het eerst op een ander apparaat uit.');
    }
    record = new Record($app.findCollectionByNameOrId('push_subscriptions'));
    record.set('endpoint', endpoint);
    record.set('lastRemindedOn', '');
  } else if (record.getString('user') !== userId) {
    record.set('lastRemindedOn', '');
  }
  record.set('user', userId);
  record.set('utcOffsets', offsets);
  if (body.remindedToday === true) {
    record.set('lastRemindedOn', rules.localParts(Date.now(), offsets).day);
  }
  $app.save(record);
  return e.json(200, { ok: true });
}, $apis.requireAuth('users'));

// --- Unsubscribe -------------------------------------------------------------------------
// Body: { endpoint }. Removes only the caller's own row; unknown endpoints are fine.
routerAdd('POST', '/api/tracker/push/unsubscribe', (e) => {
  const body = e.requestInfo().body || {};
  const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';
  if (endpoint) {
    try {
      const record = $app.findFirstRecordByData('push_subscriptions', 'endpoint', endpoint);
      if (record.getString('user') === e.auth.id) $app.delete(record);
    } catch (_) {
      // not found: nothing to do
    }
  }
  return e.json(200, { ok: true });
}, $apis.requireAuth('users'));

// --- Cron: send due reminders --------------------------------------------------------------
// Every minute (cheap: one list of the subscriptions; signing only happens for a due push).
// The day is stored before the request, so overlapping runs never push twice.
// One attempt per subscription per local day: a failure is logged (record id + status,
// never the endpoint, which is a capability URL) and not retried, so a broken key never
// makes the server hammer a push service. 404/410 = the browser dropped the subscription:
// the row is deleted. Superusers can run it by hand: POST /api/crons/trainingReminders.
cronAdd('trainingReminders', '* * * * *', () => {
  try {
    const wp = require(`${__hooks}/lib/webPush.js`);
    const rules = require(`${__hooks}/lib/reminderRules.js`);
    const subs = $app.findAllRecords('push_subscriptions');
    if (subs.length === 0) return;
    const keys = wp.parseVapidKeys($os.getenv('VAPID_PUBLIC_KEY'), $os.getenv('VAPID_PRIVATE_KEY'));
    if (!keys) return;
    const subject = rules.vapidSubject(
      $os.getenv('VAPID_SUBJECT'),
      rules.vapidSubject($os.getenv('TRACKER_PUBLIC_URL'), 'https://tracker.app.maartenveldink.nl'),
    );
    const now = Date.now();

    // Per user: reminder settings + newest completed training, read once.
    const perUser = {};
    function userState(userId) {
      if (perUser[userId] !== undefined) return perUser[userId];
      let state = null;
      try {
        const row = $app.findFirstRecordByFilter('settings', 'user = {:user}', { user: userId });
        const data = JSON.parse(toString(row.get('data')) || '{}');
        let lastTrainedAt = null;
        try {
          const found = new DynamicModel({ startedAt: '' });
          $app
            .db()
            .newQuery(
              "SELECT json_extract(data, '$.startedAt') AS startedAt FROM workouts " +
                "WHERE user = {:user} AND (deleted IS NULL OR deleted = FALSE) " +
                "AND json_extract(data, '$.status') = 'completed' " +
                "ORDER BY json_extract(data, '$.startedAt') DESC LIMIT 1",
            )
            .bind({ user: userId })
            .one(found);
          lastTrainedAt = found.startedAt || null;
        } catch (_) {
          lastTrainedAt = null; // no completed training yet
        }
        state = {
          reminderEnabled: data.reminderEnabled === true,
          reminderDays: data.reminderDays,
          reminderTime: data.reminderTime,
          lastTrainedAt: lastTrainedAt,
        };
      } catch (_) {
        state = null; // no settings row (never synced): no reminder
      }
      perUser[userId] = state;
      return state;
    }

    for (const sub of subs) {
      const state = userState(sub.getString('user'));
      if (!state || !state.reminderEnabled) continue;
      let offsets = null;
      try {
        offsets = rules.normalizeOffsets(JSON.parse(toString(sub.get('utcOffsets'))));
      } catch (_) {
        offsets = null;
      }
      const due = rules.reminderDue({
        now: now,
        reminderEnabled: state.reminderEnabled,
        reminderDays: state.reminderDays,
        reminderTime: state.reminderTime,
        utcOffsets: offsets,
        lastTrainedAt: state.lastTrainedAt,
        lastRemindedOn: sub.getString('lastRemindedOn'),
      });
      if (!due.due) continue;

      // Claim the day before sending, so an overlapping run never pushes twice.
      try {
        sub.set('lastRemindedOn', due.day);
        $app.save(sub);
      } catch (err) {
        $app.logger().error('push reminder: save failed', 'subscription', sub.id, 'error', String(err));
        continue;
      }
      const endpoint = sub.getString('endpoint');
      const req = rules.isAllowedPushEndpoint(endpoint) ? wp.pushRequest(keys, endpoint, subject, now) : null;
      let outcome = 'gone';
      let status = 0;
      if (req) {
        try {
          const res = $http.send({ url: req.url, method: req.method, body: req.body, headers: req.headers, timeout: 10 });
          status = res.statusCode;
          outcome = wp.classifyPushResponse(status);
        } catch (err) {
          outcome = 'error';
        }
      }
      if (outcome === 'gone') {
        try {
          $app.delete(sub);
          $app.logger().info('push reminder: subscription removed', 'subscription', sub.id, 'status', status);
        } catch (err) {
          $app.logger().error('push reminder: delete failed', 'subscription', sub.id, 'error', String(err));
        }
      } else if (outcome === 'error') {
        $app.logger().warn('push reminder failed', 'subscription', sub.id, 'status', status);
      }
    }
  } catch (err) {
    $app.logger().error('push reminders failed', 'error', String(err));
  }
});
