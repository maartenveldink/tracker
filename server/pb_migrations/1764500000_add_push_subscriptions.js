/// <reference path="../pb_data/types.d.ts" />

// Web Push subscriptions for the training reminder (TODO 4b, docs/plan.web-push.md).
//
// Additive and idempotent: it only creates the new `push_subscriptions` collection and
// does nothing when it already exists. Existing collections and their data are untouched.
//
// One row per browser push subscription. Only what a payload-less push needs is stored:
// the endpoint (no p256dh/auth keys, there is no encrypted payload), the device's UTC
// offset table (local time on the server, see pb_hooks/lib/reminderRules.js) and the
// local day of the last push. The account owns its rows (cascade on account delete).
//
// API rules: list/view/delete only the owner. create/update = superusers only: the app
// writes through POST /api/tracker/push/subscribe (pb_hooks/reminders.pb.js), which
// validates the endpoint against the push-service allowlist and keeps `lastRemindedOn`
// server-owned.

migrate(
  (app) => {
    try {
      app.findCollectionByNameOrId('push_subscriptions');
      return; // already there: leave it as it is
    } catch (_) {
      // not found: create it below
    }

    const users = app.findCollectionByNameOrId('users');
    const ownerRule = "@request.auth.id != '' && user = @request.auth.id";

    const collection = new Collection({ type: 'base', name: 'push_subscriptions' });
    // Fields via fields.add(): typed fields passed to the Collection constructor are
    // silently dropped in the 0.28 JSVM.
    collection.fields.add(
      new RelationField({
        name: 'user',
        required: true,
        collectionId: users.id,
        cascadeDelete: true,
        maxSelect: 1,
      }),
    );
    collection.fields.add(new TextField({ name: 'endpoint', required: true, min: 12, max: 2048 }));
    collection.fields.add(new JSONField({ name: 'utcOffsets', required: true, maxSize: 4096 }));
    collection.fields.add(new TextField({ name: 'lastRemindedOn', max: 10 }));
    collection.fields.add(new AutodateField({ name: 'created', onCreate: true }));
    collection.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }));

    collection.addIndex('idx_push_subscriptions_endpoint', true, 'endpoint', '');
    collection.addIndex('idx_push_subscriptions_user', false, 'user', '');

    collection.listRule = ownerRule;
    collection.viewRule = ownerRule;
    collection.createRule = null;
    collection.updateRule = null;
    collection.deleteRule = ownerRule;

    app.save(collection);
  },
  (app) => {
    try {
      app.delete(app.findCollectionByNameOrId('push_subscriptions'));
    } catch (_) {
      // already gone
    }
  },
);
