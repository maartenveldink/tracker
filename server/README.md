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

## Persistence (important)

Everything lives in `PB_DATA_DIR` (`/data`). On the server the container root is read-only and
only `/data` and `/tmp` are writable. `/data` is a bind mount of `~/data/tracker` on the host, and
the platform **only creates that mount when the project contains a `data/` directory**
(`lib/runtime/podman.sh` in release-scripting). That is why the repo has `data/.gitkeep`: do
not delete it, or the next deploy has no persistent `/data` and PocketBase crashes on start.
The host directory outlives deploys; its contents are never replaced by the repo.

Before putting real data on it, verify persistence once: create a record in the admin UI,
redeploy, check the record is still there.

There is **no automated backup**. The reserve copies are the JSON export in the app
(Instellingen) and the local IndexedDB copy on each signed-in device.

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

## Changing the schema later

Run PocketBase locally with `--automigrate`, change the collection in the admin UI, commit the
generated file in `pb_migrations/`, redeploy. Migrations apply on start.
