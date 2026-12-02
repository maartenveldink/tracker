# Tracker backend (PocketBase, single container)

One container serves **both** the API and the built PWA, on one origin. Design:
[`../docs/design.multi-user-sync.md`](../docs/design.multi-user-sync.md); requirements and
plan: `../docs/requirements.server-persistence.md`, `../docs/plan.server-persistence.md`.

The client stays offline-first (IndexedDB is the source during use); this backend
only provides auth, storage and per-user isolation. The sync engine is in `src/lib/sync/`.

## Files

- `../Dockerfile`: stage 1 builds the PWA (`VITE_PB_URL=same-origin`), stage 2 is
  PocketBase 0.28.4 (pinned) with the PWA in `/pb_public`.
- `entrypoint.sh`: creates the superuser from env, then `pocketbase serve` on `$PORT`.
- `pb_migrations/`: the collection schema as code (auto-applied on start).
- `pb_hooks/signup.pb.js`: closed sign-up (first account only).
- `pb_hooks/share.pb.js`: public share page `GET /s/{token}` (no login; 200/404/410, contract in
  `../docs/shared-workout-format.md`). The HTML is rendered by the pure `pb_hooks/lib/sharePage.js`,
  tested with Vitest in `test/sharePage.test.js` (`npm test`; `test/loadHookLib.js` loads a CommonJS
  hook lib the way the JSVM does). `og:image` is `<TRACKER_PUBLIC_URL>/pwa-512x512.png`
  (from `public/`, built into `/pb_public`). The route skips PocketBase's request log so tokens stay out of `_logs`.
- `pb_hooks/shareMaintenance.pb.js`: upkeep of `shared_workouts` (rules pure in `pb_hooks/lib/shareRules.js`,
  tests in `test/shareRules.test.js`): create checks (token shape, `expiresAt` now+1 h..now+90 d, payload
  ≤ 64 KiB and `v: 1`, the workout must be a non-deleted one of the same user, max 50 active links per user;
  400 with a Dutch message, superusers skip them), cascade (a workout tombstone or delete removes its links of
  the same owner; errors are logged, never fail the sync) and the daily cron `shareCleanup` (03:17, removes
  links expired more than a day ago; run by hand as superuser with `POST /api/crons/shareCleanup`).
- `pb_hooks/backup.pb.js`: daily backup + `GET /api/tracker/backup-status`, see "Backup and restore".
- `pb_hooks/reminders.pb.js`: training reminder + habits/weigh/streak/week-review reminders via Web Push (`/api/tracker/push/*` + cron `trainingReminders`),
  see "Push reminder".
- **Rate limit for `/s/` (set by a human in the admin UI, the app does not):** Settings → Rate limits on, keep
  the defaults and add label `/s/`, 20 requests / 60 s, audience Guest; also set Settings → Trusted proxy to the
  header the reverse proxy sets, or all visitors share one bucket. Review and details: `../docs/review.share-link.md`.

## Configuration (environment)

| Variable | Meaning |
|---|---|
| `PORT` | Listen port. Default 8080 (what `prod-cli` expects). |
| `PB_DATA_DIR` | Data dir (SQLite + uploads). Default `/data`. **Must be persistent.** |
| `PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD` | If both are set, the superuser is created/updated on every start. Set them in the beheerpagina (never in git). |
| `TRACKER_ALLOW_SIGNUP` | `true` allows registration beyond the first account. Default: closed. |
| `TRACKER_PUBLIC_URL` | Base URL for the share page's `og:url`/`og:image` (never taken from the `Host` header). Default `https://tracker.app.maartenveldink.nl`. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | **Secrets.** Key pair for the push reminder (base64url, see "Push reminder"). Not set, malformed or not a pair = push is off (the app says so), nothing crashes. Set them in the beheerpagina (never in git). |
| `VAPID_SUBJECT` | Optional contact for the push services (`mailto:` or `https://`). Default `TRACKER_PUBLIC_URL`, else the production URL. |

## Persistence (important)

Everything lives in `PB_DATA_DIR` (`/data`). On the server the container root is read-only and
only `/data` and `/tmp` are writable. `/data` is a bind mount of `~/data/tracker` on the host, and
the platform **only creates that mount when the project contains a `data/` directory**
(`lib/runtime/podman.sh` in release-scripting). That is why the repo has `data/.gitkeep`: do
not delete it, or the next deploy has no persistent `/data` and PocketBase crashes on start.
The host directory outlives deploys; its contents are never replaced by the repo.

Before putting real data on it, verify persistence once: create a record in the admin UI,
redeploy, check the record is still there.

## Backup and restore

`pb_hooks/backup.pb.js` makes a daily database backup (cron `trackerBackup`, 03:23 UTC) with
`$app.createBackup`. PocketBase 0.28 stores it in `<PB_DATA_DIR>/backups`, so in `/data` (persistent);
no extra setting. Files are named `tracker_backup_YYYYMMDD_HHMMSS.zip`; after a successful backup only
the newest 14 of those remain (other files in that folder, such as backups made by hand in the Admin UI, are never deleted and pile up until you remove them; rules pure in
`pb_hooks/lib/backupRules.js`, tests in `test/backupRules.test.js`). A failing backup is only logged
(`_logs`, Admin UI → Logs); the app keeps running and nothing is pruned. Restarting is harmless: the job
is re-registered under the same id. Run by hand as superuser: `POST /api/crons/trackerBackup`, or check
the folder: Admin UI → Settings → Backups. The zip holds the full database and uploads (all users), so
treat it like the database itself.

The app shows `Laatste server-back-up: <datum>` under Instellingen → Gegevens (signed in only), read from
`GET /api/tracker/backup-status` (needs a signed-in user, returns only the time, never files or paths).

**Limit:** the backups live next to the database on the same disk, so they protect against corruption and
mistakes, not against losing the whole `/data` disk. Copy `/data/backups` off the server now and then
(host path `~/data/tracker/backups`). The other reserve copies are the JSON export in the app and the
local IndexedDB copy on each signed-in device.

**Restore** (a human does this; it replaces the live data):
1. Take the zip you want from `/data/backups` (or download it in Admin UI → Settings → Backups).
2. Easiest: Admin UI → Settings → Backups → ⋯ next to the file → **Restore**; PocketBase restarts on the
   restored data (if the app does not come back by itself, restart it from the beheerpagina).
3. By hand (app stopped; first copy the current `/data` somewhere): remove `data.db`, `auxiliary.db`, their `-wal`/`-shm` files and `storage/` from `/data` (keep `backups/`), then unzip the backup into `/data` (it contains
   `data.db`, `auxiliary.db` and `storage/`), start the app. Migrations then run on the restored database.
4. Check by logging in: your data is there; the clients pick up the server state on their next sync.

## Push reminder

Training reminder as a real notification while the app is closed (TODO 4b, `../docs/plan.web-push.md`).
The push has **no payload**: the service worker (`src/sw/pushSw.ts`, built to `push-sw.js`) builds the text
from the local IndexedDB (TODO 10; fallback "Er staat iets voor je klaar"); no training data, names or e-mail travel through the push services. The server only signs the VAPID JWT
(ES256 in plain JS, `pb_hooks/lib/webPush.js`, ~40 ms per push in the JSVM).

- Collection `push_subscriptions` (`1764500000_add_push_subscriptions.js`): `user` (cascade on account
  delete), `endpoint`, `utcOffsets` (the device's UTC offsets for the coming year: the JSVM has no time
  zones), `lastRemindedOn`. Owner-only list/view/delete; create/update superusers only, the app writes via
  `POST /api/tracker/push/subscribe` / `unsubscribe` (signed in; endpoint must be a known push service:
  `fcm.googleapis.com`, `*.push.services.mozilla.com`, `web.push.apple.com`/`*.push.apple.com`, `*.notify.windows.com`) and reads the key via `GET /api/tracker/push/config` (`publicKey: null` = off).
- Cron `trainingReminders` (every minute): per subscription, the rule of the app (`lib/reminderRules.js`,
  mirror of `src/features/training/lib/reminders.ts`): reminder on, chosen weekday, local time passed, no
  completed training today, not yet pushed today. One attempt per device per day (the day is stored before sending); 404/410 = the row is
  removed; other failures are logged with record id + status only. Run by hand: `POST /api/crons/trainingReminders`.

**More kinds (TODO 9):** the same cron also decides habits (every day at the set time while a scheduled habit is
open), weigh-in (chosen weekday, no weight in the running Monday-Sunday week), streak (chosen weekday, a streak
of >= 2 weeks counted back from last week, nothing trained this week) and week review (chosen weekday, always).
The rules are `dueKinds` in `pb_hooks/lib/reminderRules.js`, a mirror of `dueReminders`
(`src/features/training/lib/reminderTypes.ts`): keep them in step. The settings (`habitsReminder*`,
`weighReminder*`, `streakReminder*`, `weekReviewReminder*`, next to `reminder*`) come from the synced `settings` row;
the facts are read from `workouts`, `habits`, `habit_logs`, `body_weights` (tombstones and archived habits skipped,
`pb_hooks/lib/reminderFacts.js`), only for a kind whose day/time has come and that was not pushed today.
Local day/week = the device's UTC-offset table, as for the training reminder.
- **One push per device per run**, however many kinds are due (still payload-less: the service worker, TODO 10,
  decides the text from local data). Each due kind is claimed for the local day before sending:
  training in `lastRemindedOn`, the others in `remindedKinds` (JSON `{kind: "YYYY-MM-DD"}`, migration
  `1764600000_add_push_reminded_kinds.js`, additive + idempotent: only adds the field). A failed send is not retried that day.
  `POST /subscribe` also takes `remindedKinds` (new kinds whose card this device already showed today).
- Local test with a real PocketBase and a fake push service (HTTPS echo behind a CONNECT proxy, throw-away
  certificate, nothing leaves the machine): `PB_BIN=/path/to/pocketbase node server/test/localPush.mjs` (needs
  `openssl`; add `DEBUG=1` for the PocketBase log). It checks habits open/done/archived, weigh, week review, streak,
  several kinds = one push, no duplicates, 410 cleanup and everything off without VAPID keys.

**Turning it on (a human):**

1. `node scripts/generate-vapid-keys.mjs` (prints both values; keep them, never commit them).
2. Beheerpagina: set the secrets `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (optional `VAPID_SUBJECT`,
   e.g. `mailto:you@example.org`), then deploy/restart.
3. Test: in the app (installed PWA, signed in) Instellingen → Herinnering → Trainingsherinnering on →
   "Pushmelding op dit apparaat" on. Set "Vanaf" to a minute from now on today's weekday, close the app,
   wait up to a minute: "Tracker · Tijd om te trainen". Tapping it opens the app. Not on a day you already
   trained (finished workout). For a second test the same day: Admin UI → `push_subscriptions` → empty
   `lastRemindedOn`. Logs: `push reminder …` lines.

A new key pair makes every existing subscription useless; the app resubscribes with the new key on its next
start. Until then the push services refuse the old rows (usually 401/403): that is logged once a day per row and
the row stays (it is not "gone"); remove such rows in the Admin UI if a device never comes back. `VAPID_SUBJECT`
must start with `mailto:` or `https://`, otherwise the default is used. On an iPhone push only works from the app on the home screen (iOS 16.4+).

## First start

1. Deploy (see "Deploy (productie)" in `../CLAUDE.md`).
2. Open `https://<app-domain>/`, register your account (username + password). That is
   the only account that can register itself; sign-up is closed afterwards.
3. Admin UI: `https://<app-domain>/_/` (superuser from the env above).
4. **Token duration (a human sets this, the app does not):** Admin UI → Collections → `users` →
   ⚙ (Edit collection) → Options → Tokens → **Auth duration**, advice `7776000` s (90 days; the
   PocketBase default is 14 days). The app extends a still-valid token once fewer than 7 days are
   left (at start and on every sync), so an active user never runs into an expired session; only
   after a long time without opening the app does it show "Sessie verlopen" with "Opnieuw
   inloggen" (keeps local data). Keep it above 7 days, or the app refreshes at most every 10 min.

## Local test

```bash
docker build -t tracker-pb .
docker run --rm -p 8080:8080 -v "$PWD/.pbdata:/data" \
  -e PB_ADMIN_EMAIL=admin@example.com -e PB_ADMIN_PASSWORD=change-me-please tracker-pb
```

## Collections

`exercises`, `schemas`, `workouts`, `body_weights`, `habits`, `habit_logs`, `settings`:
each stores the whole client document in a `data` JSON field plus `clientUpdatedAt`
(last-write-wins), `deleted` (tombstone) and a `user` relation. API rules on every
collection: `@request.auth.id != '' && user = @request.auth.id`.

`shared_workouts` (public share links, `1764400000_add_shared_workouts.js`) is different: an `owner`
relation, owner-only list/view/create/delete, no update (superusers only), and no public rule (the page
`/s/{token}` reads it in a hook). Contract: `../docs/shared-workout-format.md`, section 3.

`push_subscriptions` (push reminder, `1764500000_add_push_subscriptions.js`, + `remindedKinds` from `1764600000_add_push_reminded_kinds.js`): `user` relation, owner-only
list/view/delete, create/update via the hook routes only. See "Push reminder".

## Changing the schema later

Run PocketBase locally with `--automigrate`, change the collection in the admin UI, commit the
generated file in `pb_migrations/`, redeploy. Migrations apply on start.
