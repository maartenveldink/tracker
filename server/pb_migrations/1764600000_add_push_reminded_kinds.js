/// <reference path="../pb_data/types.d.ts" />

// Push reminder kinds (TODO 9): per subscription, the local day of the last push per
// *new* kind (habits, weigh, streak, weekReview) as a small JSON object
// `{ "habits": "2026-12-01", ... }`. The training reminder keeps using `lastRemindedOn`.
//
// Additive and idempotent: it only adds the `remindedKinds` field to `push_subscriptions`
// when it is missing (and does nothing when the collection does not exist). Existing
// rows and fields are untouched; an empty value means "nothing pushed yet".

migrate(
  (app) => {
    let collection;
    try {
      collection = app.findCollectionByNameOrId('push_subscriptions');
    } catch (_) {
      return; // 1764500000 creates it; nothing to extend
    }
    if (collection.fields.getByName('remindedKinds')) return; // already there
    collection.fields.add(new JSONField({ name: 'remindedKinds', maxSize: 2048 }));
    app.save(collection);
  },
  (app) => {
    try {
      const collection = app.findCollectionByNameOrId('push_subscriptions');
      if (collection.fields.getByName('remindedKinds')) {
        collection.fields.removeByName('remindedKinds');
        app.save(collection);
      }
    } catch (_) {
      // already gone
    }
  },
);
