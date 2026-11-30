# End-to-end testing architecture

Tracker's end-to-end (e2e) suite drives the **real app in a real browser** and
asserts on what a user would see. It exists because the app is offline-first
with no backend: the interesting behaviour lives in the interplay between
React, Dexie/IndexedDB and the router — exactly the seams that unit tests miss.

- **Runner:** [Playwright Test](https://playwright.dev) (`@playwright/test`)
- **Config:** [`playwright.config.ts`](../playwright.config.ts)
- **Tests:** [`e2e/`](../e2e)

## Quick start

```bash
nvm use                       # Node 22 (see .nvmrc)
npx playwright install chromium   # one-time: download the browser
npm run e2e                   # run the suite (auto-starts the dev server)
npm run e2e:ui                # interactive UI mode (watch, time-travel)
npm run e2e:report            # open the last HTML report
npm run e2e:typecheck         # type-check the e2e sources
```

You don't need to start `npm run dev` yourself — Playwright's `webServer` boots
it and reuses an already-running one locally.

## Folder structure

```
e2e/
  fixtures/
    app.ts            # custom test fixtures — inject page objects
  pages/              # Page Objects (one per screen)
    ExercisesPage.ts  ExerciseFormPage.ts
    SchemasPage.ts    SchemaEditorPage.ts   SchemaDetailPage.ts
    StartWorkoutPage.ts  WorkoutPage.ts
    DashboardPage.ts  ProgressPage.ts       SettingsPage.ts
    WorkoutSummaryPage.ts  # summary + "Training delen" sheet
  tests/              # specs (*.spec.ts)
    smoke.spec.ts        superset.spec.ts   superset-advanced.spec.ts
    exercises.spec.ts    exercise-advanced.spec.ts
    schemas.spec.ts      schemas-advanced.spec.ts
    workout.spec.ts      workout-advanced.spec.ts
    settings.spec.ts     dashboard.spec.ts  progress.spec.ts
    progressive-overload.spec.ts   streak.spec.ts   bodyweight-sets.spec.ts
    unilateral-sets.spec.ts        workout-insert-exercise.spec.ts
    schema-import.spec.ts          coach-summary.spec.ts
    import-data.spec.ts            deleted-exercise.spec.ts
    deload.spec.ts                 calendar.spec.ts        exercise-goal.spec.ts
    habits.spec.ts                 suggest-workout.spec.ts error-boundary.spec.ts
    share-summary.spec.ts  # "Training delen" without a backend
    a11y.spec.ts  # touch targets + wide-screen column (DESIGN §11)
  tsconfig.json       # type-checking config for the e2e sources
```

## Coverage

The suite exercises the main user flows across the app:

- **Exercises** — create, search, edit, delete.
- **Schemas** — create, copy, delete, a share → re-import round-trip (which also
  proves supersets survive sharing), multi-day schemas (build + start a chosen
  day), and the muscle-coverage breakdown.
- **Supersets** — link/unlink in the editor; in the live workout a pair shows
  the E2 zigzag (A1 → B1 → A2 …, "Superset" above the timer, a round logged A
  then B with rest only after B and "na B" on the idle ring, the Gedaan row per
  round with the difference to last time, the plus dot adding a round); groups
  of three keep the pill view and alternate A → B → C. Linking in the live
  overview sheet (`superset-live-link.spec.ts`): a free workout links two
  exercises into the zigzag and unlinks them again (logged sets stay), a third
  joins as a group of three, and a started exercise offers no link button.
- **Live workout** — free and schema-based workouts to summary, pause/resume,
  weight carry-over, rest ring + rust-balk (ring tap opens the bar, ±15 s, closes on a tap on the time or after 3 s, idle tap on the time starts the rest), the B1 set registration
  (Gedaan list with the difference per set, opening a logged set and "Opslaan"),
  no set limit: past 8 sets the plus dot stays, the set row scrolls (starts
  right-aligned) and opening set 1 via the Gedaan list scrolls it into view.
- **Progressive overload** — hitting the target reps bumps the next suggestion.
- **Suggested workout** (same collapsible card as the schema editor; expand a card
  for swap, superset link and the same Sets/Reps/Max reps/Startgewicht/Rust fields) — the cold-start full-body suggestion, target-duration
  control, adding an exercise, and the swap-for-similar sheet (also on the schema editor card).
- **Progression** — the summary's "Vooruitgang" flag vs an all-time PR, and the
  Progress "Progressie" tab listing an exercise's % 1RM change.
- **Training delen** (`share-summary.spec.ts`) — CI has no backend, so it checks what works
  without a server: in the summary's share sheet "Deellink maken" is disabled with an
  explanation (`share-link-unavailable`), "Als tekst delen" still copies the text, and there is
  no image option any more. Creating/revoking a real link needs PocketBase and is checked by
  hand after deploy.
- **Progress & history** — records board, workout history + delete, body-weight
  logging.
- **Dashboard** — quick weigh-in, resume active workout, streak, deload card.
- **Schema import & AI-coach** — readable-JSON import (valid, invalid with per-path errors, unknown exercise), "Kopieer voor AI" summary/clipboard.
- **Sets & workout edits** — bodyweight sets count, unilateral set pairs removed together, the D1U zigzag for unilateral exercises (L1 → R1 → L2, the right side starts with the left's reps, rest only after the right side, idle ring "na R", Gedaan row `Set 1 · 20 kg · L 12 · R 12`, adjusting a side with "Opslaan"), an added exercise lands after the last finished one.
- **Data** — export → wipe → import (replace and merge), dates revived, `schemaId` remapped; deleted exercises keep their name in history.
- **Exercise detail** — a list row opens `/exercises/:id` (`exercise-info` card, goal, 1RM chart, sessions); `exercises.open(name)` goes on via "Bewerk" to the form, `exercises.openDetail(name)` stays on the detail page.
- **Progress extras** — month calendar, weekly average chart (`weekly-average.spec.ts`), exercise goal progress bar, deload suggestion.
- **Accessibility** — `a11y.spec.ts`: touch targets >= 44px (tabs, calendar buttons) and the 560px nav column on a wide viewport. No automated contrast check; contrast is measured against the tokens (see `docs/redesign-wp8-review.md`).
- **Settings** — 1RM formula, weight-step and muscle-detail persistence,
  clear-all, and a data export → wipe → import round-trip.

A test reads as intent, not mechanics:

```ts
await schemaEditor.addExercise('Barbell Bench Press');
await schemaEditor.addExercise('Barbell Row');
await schemaEditor.linkWithPrevious('Barbell Row');
await expect(schemaEditor.supersetGroups).toHaveCount(1);
```

## Design choices

### 1. Test against the real app, not mocks
The app has no server to stub. Its logic is in the UI + IndexedDB. So the suite
runs the actual Vite dev build and interacts through the DOM. The
`webServer` block in the config owns the server lifecycle; `reuseExistingServer`
keeps the local loop fast.

### 2. Isolation via a fresh browser context
Every Playwright test gets its own browser context, which means its own empty
IndexedDB. On first navigation the app seeds its 25 default exercises, so each
test starts from a clean, known state **without any manual database teardown**.
This is why specs never clean up after themselves and never collide.

### 3. Page Object Model + fixtures
Selectors and interactions live in [`e2e/pages`](../e2e/pages); specs describe
scenarios. This keeps specs readable and centralises the churn when the UI
changes. Page objects are handed to specs through Playwright
[fixtures](../e2e/fixtures/app.ts) (`schemaEditor`, `startWorkout`, `workout`),
so there is no manual construction and no shared mutable state between tests.

### 4. Selector strategy: user-facing first, semantic `data-testid` where needed
In priority order:
1. **Role/label/text** — `getByRole`, `getByLabel`, `getByText`, and the
   `aria-label`s the app already sets on icon-only buttons (e.g.
   `"Superset met vorige"`). These double as accessibility checks.
2. **`data-testid`** — only for a handful of *structural* hooks that have no
   good user-facing selector, listed below.

We deliberately **never** assert on Tailwind classes (e.g. `bg-blue-950/30`):
that couples tests to styling and breaks on cosmetic changes. The few test IDs
are semantic and style-independent.

| `data-testid`     | Element                              | Used for |
|-------------------|--------------------------------------|----------|
| `superset-group`  | superset wrapper (schema editor, suggested workout & live workout) | asserting a group exists / is dissolved |
| `exercise-edit-card` | the shared collapsible exercise card (schema editor and suggested workout; toggle = `button[aria-expanded]`) | scoping actions to one row; `schemaEditor.expand(name)` / `suggest.expand(nth)` open it first, the superset button, swap and steppers only exist expanded |
| `current-exercise`| the current exercise on the live screen | following the app's focus (name, set list) |
| `set-goal` / `set-goal-weight` | set card: "Doel 8–12" under Herhalingen, "Doel 60 kg" under Gewicht (each absent without a plan / without a positive planned weight; there is no chip at the top) | asserting the schema expectation |
| `weight-input`    | weight input in the set card (live workout) | entering weight |
| `reps-input`      | reps input in the set card (live workout)   | entering reps |
| `set-row`         | a set dot in the set progress (one per set, bilateral exercises), `data-state` done/open/todo, `aria-pressed` = opened | counting sets, opening a set |
| `side-dot`        | a dot of the unilateral zigzag (one per side, order L1, R1, L2, …), `data-set` (1-based), `data-side` left/right, `data-state`, `aria-pressed` = opened | `workout.sideDots`, `workout.sideDot(set, side)`; `setCount()` counts its left dots |
| `superset-dot`    | a dot of the superset-pair zigzag (E2, order A1, B1, A2, …; an empty part has none), `data-set` (1-based round), `data-part` A/B, `data-shown` = belongs to the exercise on screen, `data-state`, `aria-pressed` = opened | `workout.supersetDots`, `workout.supersetDot(set, part)`; `setCount()` / `removeLastSet()` use the shown member's dots |
| `superset-label`  | the small "Superset" word above the timer (pair only) | `workout.supersetLabel` |
| `superset-badge`  | the superset pill next to the name (only groups of three or more) | `workout.supersetBadge` |
| `rest-ring-idle`  | the idle rest ring (no rest running; "na R" on a unilateral exercise, "na B" in a superset pair, else the rest duration) | `workout.restRingIdle` |
| `done-row`        | a row of the "Gedaan" list (every logged set, oldest first, inside the scrollable `done-list`; logged set + difference to last time; unilateral: one row per set with both sides logged; superset pair: one row per finished round, `Set 1 · 60 × 10 · 50 × 12`) | asserting logged values and the difference |
| `overview-row`    | an exercise row in the overview sheet| status per exercise ("Klaar", "Nu") |
| `overview-superset-toggle` | "Superset met vorige" / "Ontkoppelen" in an overview row (aria `${name} koppelen als superset met vorige` / `${name} ontkoppelen`) | `workout.linkWithPrevious(name)`, `workout.unlinkFromPrevious(name)`, `workout.overviewLinkButton(name)` |
| `rest-timer`      | the running rest ring (`role="timer"`, only while resting; idle it is `rest-ring-idle`) | asserting rest starts (only) after a round |
| `rest-bar`        | the rust-balk (−/time/+, replaces ring + main button while open); `rest-bar-time` is the time inside | `workout.restBar`, `openRestBar()`, `adjustRest()`, `closeRestBar()`, `restBarSeconds()` |
| `rest-ended-announcement` | visually hidden `aria-live` region | announcing the end of the rest once |
| `share-link-unavailable` | the explanation under the disabled "Deellink maken" in the share sheet (no server, not logged in, offline, nothing to share) | `summary.linkUnavailable` |
| `share-link-created` / `share-link-row` / `share-link-status` | the new link (url, "Geldig tot", Kopieer/Deel), a row of "Actieve links voor deze training" (with "Intrekken"), the status line | only with a backend (not in CI) |
| `celebration`     | the progress-celebration overlay     | asserting the burst plays on a better session |

> The live workout shows one exercise at a time (`current-exercise`); the
> overview sheet (`overview-row`) is the list of all of them. The older
> `exercise-card` / `quick-reps` / `set-weight` hooks no longer exist.

### 5. Mobile-first viewport
The app is mobile-first, so the single project uses `devices['Pixel 5']`
(mobile Chromium with touch). One browser keeps CI fast and matches the primary
target; more browsers/devices can be added as extra `projects` later.

### 6. Fail-only artifacts
Traces (`on-first-retry`), screenshots and video are captured **only on
failure**, keeping green runs cheap while giving a full replay when something
breaks. Retries are enabled in CI (`2`) to absorb rare flakiness; `0` locally so
failures surface immediately.

### 7. CI
[`.github/workflows/e2e.yml`](../.github/workflows/e2e.yml) runs on pushes to
`main` and on PRs: Node 22, `npm ci`, `npx playwright install --with-deps
chromium`, then `npm run e2e`. The HTML report is uploaded as an artifact.

## App-specific gotchas (handled in the page objects)

State that round-trips through IndexedDB is asynchronous, so a few flows need an
explicit wait — encapsulated in the page objects, not repeated in specs:

- **Recent-use warning (CT-06)** — starting a schema used within 48h shows a
  "Toch starten" confirmation first; `StartWorkoutPage.start` clicks it if
  present, so re-running the same schema (e.g. the progressive-overload test)
  works.
- **Set completion** — a logged weight round-trips before it counts, so
  `completeActiveSet` waits briefly between entering the weight and tapping reps.

- **Never navigate away before a write is proven saved.** A `goto`/`reload`
  in the middle of an IndexedDB transaction aborts it and the data is gone. Wait
  in the page object for something the app does only *after* saving (a redirect
  URL, a toast, a control that reads its state from the DB). A `waitForURL` regex
  must not match the start URL (use `(?!new$)` to exclude `/schemas/new`).
- **Use web-first assertions** (`toContainText`, `expect.poll`) instead of
  reading text once. "Not in this list" only counts after the list was visibly
  filled.
- **Fixed dates:** use `fixtures/fixedDate.ts` (it pins the clock on every page
  load), not `page.clock` (Dexie crashes with "this is not a Date object").
- **Clipboard:** the system clipboard is shared between parallel contexts;
  capture what the app passes to `clipboard.writeText` per page.
- **`aria-disabled` controls are not clickable for Playwright**; use
  `click({ force: true })` to prove a click does nothing.
- **Filters:** a name filter such as `streak` also matches the worktree path;
  pass the full spec path (`e2e/tests/streak.spec.ts`).
- **Low-memory machines:** run with `--workers=1`; three workers got OOM-killed.

## Adding a test

1. Reuse or extend a page object in `e2e/pages` — put selectors and actions
   there, not in the spec.
2. If you need a new structural hook, add a semantic `data-testid` in the app
   and document it in the table above. Prefer a role/label selector first.
3. Write the spec in `e2e/tests/*.spec.ts` using the `test`/`expect` from
   [`e2e/fixtures/app.ts`](../e2e/fixtures/app.ts) (not straight from
   `@playwright/test`) so the page-object fixtures are available.
4. Keep tests independent — rely on the fresh-context isolation, don't depend on
   another test's data.
5. Run `npm run e2e:typecheck` and `npm run e2e` before pushing.
