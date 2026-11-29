/// <reference path="../pb_data/types.d.ts" />

// Public share links of a finished workout (SHARE-S1).
// Contract: docs/shared-workout-format.md, section 3.
//
// Additive and idempotent: it only creates the new `shared_workouts` collection and does
// nothing when it already exists. Existing collections and their data are not touched.
//
// API rules (contract 3.4):
// - list/view/delete: only the owner (`owner = @request.auth.id`).
// - create: only for yourself (`owner` and the raw `@request.body.owner` must be the
//   signed-in user); the rest of the checks (token, expiresAt, payload, workout ownership,
//   max 50 active links) are in pb_hooks/shareMaintenance.pb.js.
// - update: null = superusers only. Revoking = delete, extending = a new link.
// - No public rule: the public page GET /s/{token} reads the record with $app in a hook
//   (pb_hooks/share.pb.js), never through the REST API.

migrate(
  (app) => {
    try {
      app.findCollectionByNameOrId('shared_workouts');
      return; // already there (e.g. created by hand): leave it as it is
    } catch (_) {
      // not found: create it below
    }

    const users = app.findCollectionByNameOrId('users');
    const ownerRule = "@request.auth.id != '' && owner = @request.auth.id";

    const collection = new Collection({ type: 'base', name: 'shared_workouts' });
    // Fields via fields.add(): typed fields passed to the Collection constructor are
    // silently dropped in the 0.28 JSVM (checked locally).
    collection.fields.add(
      new TextField({
        name: 'token',
        required: true,
        min: 22,
        max: 64,
        pattern: '^[A-Za-z0-9_-]{22,64}$',
      }),
    );
    collection.fields.add(
      new RelationField({
        name: 'owner',
        required: true,
        collectionId: users.id,
        cascadeDelete: true,
        maxSelect: 1,
      }),
    );
    // Client Workout.id = record id in `workouts`; text, not a relation (contract 3.2).
    collection.fields.add(
      new TextField({ name: 'workoutId', required: true, min: 15, max: 15, pattern: '^[a-z0-9]{15}$' }),
    );
    collection.fields.add(new JSONField({ name: 'payload', required: true, maxSize: 65536 }));
    collection.fields.add(new TextField({ name: 'title', required: true, min: 1, max: 80 }));
    collection.fields.add(new DateField({ name: 'expiresAt', required: true }));
    collection.fields.add(new AutodateField({ name: 'created', onCreate: true }));

    collection.addIndex('idx_shared_workouts_token', true, 'token', '');
    collection.addIndex('idx_shared_workouts_owner', false, 'owner', '');
    collection.addIndex('idx_shared_workouts_workoutId', false, 'workoutId', '');
    collection.addIndex('idx_shared_workouts_expiresAt', false, 'expiresAt', '');

    collection.listRule = ownerRule;
    collection.viewRule = ownerRule;
    collection.createRule = ownerRule + ' && @request.body.owner = @request.auth.id';
    collection.updateRule = null;
    collection.deleteRule = ownerRule;

    app.save(collection);
  },
  (app) => {
    // Down: drop only this collection (and with it every share link).
    try {
      app.delete(app.findCollectionByNameOrId('shared_workouts'));
    } catch (_) {
      // already gone
    }
  },
);
