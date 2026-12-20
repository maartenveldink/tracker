# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Tracker is a personal fitness PWA for planning and logging strength training sessions. Data is stored locally in IndexedDB (offline-first). When built with `VITE_PB_URL` the app also requires a login and syncs to a self-hosted PocketBase (`server/`, `src/lib/sync/`, `src/features/auth/`); without it the app runs purely local. Practically single-user.

## Tech Stack

- **Frontend:** React 19 + TypeScript + Vite 6
- **Styling:** Tailwind CSS 3
- **Database:** IndexedDB via Dexie.js 4
- **PWA:** vite-plugin-pwa (service worker, installable)
- **Routing:** React Router v7
- **Node.js:** 22 (see `.nvmrc`; `engines` is `>=22.12`, Vitest 5 requires it)

## Commands

```bash
npm run dev      # Start dev server (http://localhost:5173)
npm run build    # TypeScript check + Vite production build
npm run preview  # Preview production build
npx tsc --noEmit # Type-check only
npm test         # Vitest unit tests (pure logic only, Node, fast)
npm run e2e      # Playwright end-to-end tests (auto-starts dev server)
```

## Testing

Two layers, deliberately small:

- **Vitest** (`npm test`, config `vitest.config.ts`, Node environment, `src/**/*.test.ts`)
  for **pure logic only** that can really go wrong: state machines, derived
  calculations (1RM, plateau, averages), celebration triggers. No jsdom, no
  component or UI tests, no tests for trivial helpers. Test files sit next to the
  lib (`sets.ts` -> `sets.test.ts`).
- **Playwright e2e** (`e2e/`, Page Object Model + fixtures, mobile Chromium) drives
  the real app + IndexedDB and covers the UI; CI runs it on every PR. See `docs/e2e-testing.md`
  (live-workout test ids: `current-exercise`, `weight-input`, `reps-input`, `set-row`, `overview-row`, `rest-timer`).

Run `npm test` and `npx tsc --noEmit` while working; `npm run build` and
`npm run e2e` (plus `npm run e2e:typecheck` for test changes) before pushing. The
machine is small: run e2e once, never two browsers at the same time.

## Project Structure

```
src/
  db/
    index.ts      # Dexie DB class (versioned migrations) + all entity types
    muscles.ts    # Standardised muscle group definitions (global + detailed)
  hooks/
    useSettings.ts # App settings (singleton row), defaults; useSettingsState() also returns `loaded` (wait for it before a one-off decision such as playing a celebration)
  styles/
    tokens.css    # Design tokens (colours, type scale, radii, sizes, motion); Tailwind maps to these in tailwind.config.js
  components/     # App-wide shared UI (Layout bottom nav + "Meer" sheet, PageHeader, ConfirmDialog, ...)
    ui/           # Design-system primitives on the tokens: button, card, chip, list-row, stat-tile, tabs, switch, sheet, dialog, input, progress, ...
  pages/          # Top-level (non-feature) pages
    DashboardPage.tsx # Home landing: streak, week stats, recent PRs, quick weigh-in, resume
    SettingsPage.tsx  # Settings (1RM formula, muscle detail, workout density, weight steps, rest timer + defaults, data tools)
  lib/            # Cross-cutting utils (dateUtils, exportData, importData, share (text/clipboard + svg->png for charts), sharedWorkout (build the share-link payload), shareLink (create/list/revoke share links via PocketBase), pushSubscription + pushReminder (Web Push reminder, 4b), swNavigation (service-worker navigate denylist incl. `/s/`), utils)
  sw/             # Push service worker: pushSw.ts (push + notificationclick, raw read-only IndexedDB, TODO 10) + bundle.ts (esbuild IIFE → dist/push-sw.js, used by vite.config.ts)
  features/
    training/     # Exercises, schemas, live workout, progress & metrics — the whole app
      db/         # seed (25 default exercises: muscles + laterality + movement type), demo data
      hooks/      # useExercises (+ useExerciseLookup), useSchemas, useWorkout, useProgress, useBodyWeight, useCoachSummary, useWakeLock (screen on during a workout)
      lib/        # liveTraining (live-workout state machine: current exercise, set/step actions, primary button label incl. "Opslaan"), setRegistration (B1: opened set `sel`, set dots, Gedaan rows + difference per set, set-card values, "Set verwijderen" rule, rest-ring fraction/labels; D1U unilateral: isUnilateral, sideDots, zigzagLayout, pairDelta, "na R" ring text; setProgress for the overview), setRow (set-row scroll edges + fade mask), restBar (rust-balk: ±15 s step, min 15 s, running-rest adjustment, session override per exercise, 3 s auto-close), celebration ("better than last time" trigger + `finishedBetterThanLastTime`), repRecords (rep records: best weight for >= 1/3/5/8/10 reps, `repRecords` + `newRepRecords`), workoutSummary (summary: PRs, better than last time, volume delta vs the previous session of the schema day, headline, fireworks rule + `shouldPlayArrivalCelebration`), progressInsights (plateau, new PR, recent training stats), lastPerformed (last session per exercise), workoutBuild, estimateSchemaTime, activeSchemas (which schemas show on Train/Home), suggestWorkout, home (Home derived values: week dots, volume delta, last trained per muscle group, next training, empty state), schemaDays (pure schema/day helpers, re-exported by useSchemas), restTime (rest resolution + matrix), weightStep (equipment→weight increment), superset (grouping + link/unlink helpers), exerciseEditCard (shared edit card: collapsed summary `3 × 8-12 · rust 1:30 · 60 kg`, which superset action shows, expand toggle), supersetRegistration (E2 superset pair: isSupersetPair, rounds, firstOpenPart, supersetDots, roundDelta, supersetDoneRows, appendRound), metrics (ISO week/volume/PRs/heatmap), strengthTrend (strength index vs trainings per week + `frequencyInsight`), consistency (weeks in a row + average per week, all schemas), sets (shared set predicates: isCompletedSet/isWeightedSet/setVolume/isWarmupSet/removeSetAt/pairPartnerIndex), plates (schijvencalculator: `platesPerSide`, `formatPlates`, `normalizePlates`), warmup (warm-up suggestion `warmupSets`, `withWarmupSets`, `canAddWarmup`, `workingIndex`), insertPosition (where an added exercise lands), deload (stall detection), deloadDismiss, goalProgress (exercise goal %), calendarMonth (month grid), reps, schemaShare, schemaJson (readable schema format: validation + mapping + schemaToJson), reminders (training reminder rule `shouldRemind`, pure + tests), reminderNotification (push notification text for the service worker, TODO 10), oneRM (1RM formulas, pure), reminderTypes (extra reminder kinds + `dueReminders`, pure + tests), weekReview ("Jouw week": `weekBounds`, `weekReview`, `weekReviewSummary`, pure + tests), coachSummary / coachPrompt (analysis summary + prompt for Claude)
      pages/      # Exercise* (ExerciseDetailPage = `/exercises/:id`: info card + shared ExerciseDetail; edit via `/exercises/:id/edit`), Schema*, SchemaImport, StartWorkout, SuggestWorkout, Workout, WorkoutEdit, WorkoutHistory, WorkoutSummary, Progress
      components/ # ExerciseDetail (goal + 1RM chart + sessions, shared by Progress and the exercise detail page); ExerciseForm; ExerciseEditCard (shared collapsible exercise card + ExerciseEditList + StepperRow, used by Schema bewerken and the Voorgestelde training, see below); Live* (B1 set registration): LiveSetProgress (set dots), LiveZigzagRow (shared zigzag track), LiveSideProgress (D1U zigzag for unilateral exercises), LiveSupersetProgress (E2 zigzag for a superset pair), LiveSetRowScroller (shared horizontal set-row scroller with per-edge fade), LiveSetCard (two-column steppers), LiveDoneList (Gedaan list with difference), LiveRestRing (rest ring next to the main button; tap opens the rest bar), LiveRestBar (rust-balk: −/time/+ over the full width), LiveOverviewSheet, LiveAddExerciseSheet, LivePlatesSheet (schijven per kant); ExerciseMoment, CelebrationEffects (fireworks/confetti, live workout + summary), WeeklySetsCard, PeriodChips, chartTheme (chart colours from tokens), MuscleChip, BodyWeightSection, RecordsBoard, RepRecordsTable (rep-records table + one-line `RepRecordsLine`), ReminderCard (Home), ReminderSettings (Settings), ConsistencyHeatmap, TrainingCalendar, VolumeTrendChart, StrengthFrequencyChart, WorkoutHistory, MuscleVolumeBars, GoalProgressBar, DeloadCard, CoachCopySection
    habits/       # Habit tracker (/habits): pages/ (list, detail, form), components/ (HabitControl, HabitHeatmap, HabitsTodayCard), hooks/useHabits, lib/schedule (pure schedule + streak logic)
  App.tsx         # Routes (Dashboard is "/"), lazy-loads the Progress page
  main.tsx        # Entry point (seeds DB, inits settings, renders app)
  index.css       # Tailwind directives
```

## Conventions

- **Language:** TypeScript strict mode, no `any`
- **Styling:** Tailwind utility classes, dark theme (slate palette), mobile-first
- **Data access:** Dexie `useLiveQuery` for reactive reads; plain async functions for writes
- **Components:** Function components, no class components
- **Naming:** PascalCase for components, camelCase for hooks/functions, kebab-case for files would be fine but currently PascalCase for pages/components
- **No external state management:** Dexie live queries replace Redux/Zustand
- **Exercise names in history/schemas:** look names and metadata up via `useExerciseLookup` (includes soft-deleted exercises). Pickers and suggestions keep using `useExercises` (excludes deleted).
- **Warm-up sets:** `WorkoutSet.warmup?: true` (no index/Dexie version; travels in export/import/sync as part of the workout document). `isCompletedSet` (hence `isWeightedSet`/`setVolume`, 1RM, PRs, celebration, summary, consistency, `lastPerformed`, previous-session refs, coach summary) excludes warm-ups centrally; new set counters must use these predicates, never a bare `.completed`. See "Opwarmsets" below.
- **Sets without weight:** a completed set with reps > 0 counts as a set even without weight (bodyweight work), but contributes 0 kg volume and no 1RM/PR. Use the predicates in `features/training/lib/sets.ts`.
- **Deleted workouts leave no trace:** `deleteWorkout` writes a content-free tombstone (`src/db/workoutTombstone.ts`: only `id` + sync fields mean anything) when a backend is configured (`backendConfigured()`), and really deletes the row without one. DB v22 emptied older workout tombstones once (removed them without a backend). Export skips tombstones.
- **Session expiry / relogin:** the token is extended while still valid (< 7 days left, `lib/session.ts` + pure `lib/authSession.ts`); a refused token is sync state `session-expired` ("Sessie verlopen", not "Offline") with **Opnieuw inloggen** (`features/auth/ReloginSheet.tsx`: same user only, keeps local data + cursors, then syncs). **Logging out wipes local data** (`clearAllData`); the confirm warns about unsynced rows (`lib/sync/logoutRisk.ts`) and offers a JSON backup first. See `docs/design.multi-user-sync.md`.
- **Local-only prefs** live in `localStorage`, never in `AppSettings`, export or sync; `clearAllData()` removes them: `tracker.deload.*` (deload snooze), `tracker.reminder.lastRemindedOn` (local day of the last training reminder) and `tracker.reminder.push` (this device has an accepted push subscription), both in `lib/reminderStorage.ts`. Other `tracker.*` keys (`tracker.sync.*`, `tracker.localOnly`) belong to sync/auth.

## Implemented Epics

- **Epic 1** (E1-01 to E1-08): Exercise & muscle database — CRUD, search, filter, seed data; per-exercise laterality (bilateral/unilateral) and movement type (compound/isolation) toggles; per-exercise default rest; per-exercise equipment (cable/dumbbell/plates/other) that drives the weight increment, auto-detected from name/description; optional per-exercise **goal** (`Exercise.goal` = weight × reps) with a progress bar (`lib/goalProgress.ts`, `GoalProgressBar`) on the exercise history and the Records board. Limitation: edits to default exercises (incl. a goal) are not exported/synced.
- **Epic 2** (E2-01 to E2-12): Training schemas — CRUD, exercise ordering, copy, muscle coverage analysis, suggestions, multi-day schemas; collapsible exercise cards; rest-per-set; QR/link sharing; **active schema** (`TrainingSchema.active`, optional boolean, not indexed; toggle on list + detail; Train and Home show only active schemas, all when none is active; `lib/activeSchemas.ts`; copies and shared/JSON-imported schemas start inactive (full backup import keeps the flag); synced inside the schema document, no server change); import from readable JSON (paste or file, `/schemas/import`, schema in `docs/schema-format.json`, keep in sync with `SchemaJson`).
- **Epic 3** (E3-01 to E3-09 core; E3-10..): Live workout logging — start from schema or free ("Vrije training", ad-hoc), set logging, pause/resume, summary; rest ring (tap opens the rust-balk, see "Rust-balk" below) with vibration/sound/notification alerts; quick logging; weight prefill & carry-over from previous session; previous-session references; live muscle-group volume overview (shared `MuscleVolumeBars` with the summary) to decide what to still train; an exercise added mid-workout is inserted after the last finished exercise (never inside a superset, see `lib/insertPosition.ts`).
- **Rep records** (`lib/repRecords.ts`, pure + tests, derived, no data model): per exercise the heaviest weight for at least 1/3/5/8/10 reps with date (100 kg × 8 also counts for 5). Only `isWeightedSet` working sets (warm-ups, bodyweight, deleted workouts/tombstones excluded); tie = first date wins; unilateral = a left/right pair counts with the **weaker side** (lowest weight and fewest reps), a lone side does not count. `newRepRecords(previous, session)` feeds the summary: highlight line "Nieuw record: 100 kg × 5" (dominated lower targets are hidden), counts for `hasSomethingToCelebrate`/headline (`repRecordCount`), none for an exercise without earlier weighted sets. Table in `ExerciseDetail`, one-line summary on the Records board. The share link is **not** changed (follow-up: payload version bump + server render).
- **Epic 4**: Training history per exercise with 1RM chart + session list; workout edit and delete. Progress page sections: **Records board**, **Consistency heatmap**, **Volume / muscle-balance trend**, **Body-weight tracking**, a **Workout history overview** with delete, and a **month calendar** under the heatmap (`TrainingCalendar`; Progress reads `?tab=overview`), and a **weekly average chart** under the calendar (`WeeklyAverageChart`: bars = trainings per week per month over the last 3/6/12 months, default 6; pure `monthlyWeekAverages` + `periodAverage` in `lib/calendarMonth.ts` reuse `monthWeekAverage`, empty months = 0, running month `partial` = lighter dashed bar + "t/m vandaag", dashed reference line = period average; sr-only list as table alternative; `/kalender` links to it via "Bekijk trend"). A **strength index vs trainings per week** chart sits under it (`StrengthFrequencyChart`, `lib/strengthTrend.ts`, pure + tests, derived, no data model; Recharts line = index on the left axis, bars = trainings per week on the right axis (0-7), chips 3/6/12 months = 13/26/52 weeks, select "Alle oefeningen" or one exercise, sr-only list `strength-frequency-summary`, running week = lighter dashed bar). Definition: per exercise and week the best estimated 1RM (formula from settings) of `isWeightedSet` sets (warm-ups, bodyweight, deleted workouts/tombstones out; unilateral = weaker side as in rep records; soft-deleted exercises excluded from "all"); only data inside the shown period; baseline per exercise = its best 1RM in its first 4 logged weeks; exercises with < 3 logged weeks are left out; a week = mean of (latest 1RM within the 3-week window ending that week / baseline) over the exercises in the window, needing >= 2 exercises for "all" (1 for a single exercise), else a gap; the series is scaled so the first indexed week = 100; "+8% sinds start" = last complete week vs first; chart needs >= 4 indexed weeks, else "Log minstens 4 weken om je trend te zien." Insight "Wat werkt voor jou" (`frequencyInsight`): complete weeks only, >= 12 weeks, blocks of 4 weeks (change vs the index just before the block) grouped by rounded trainings per week (<=2 / 3 / >=4), only groups with >= 2 blocks and only with >= 2 such groups, always with the "geen bewijs van oorzaak" caveat, else "Nog te weinig verschil in frequentie om iets te zeggen." The share link is not touched.
- **Dashboard** (redesigned, WP2): Home landing "Vandaag" with hero "Aan de beurt" (next schema day via rotation, else suggestion; empty state "Begin je eerste training"), week card with day dots, stat tiles (streak + "gem. 3,2×/week", volume + delta, weight with "+ Log" sheet), "Laatst getraind" per muscle group, recent PRs, habits — powered by `metrics` + `home` libs. The "Deze week" card is a link to the month overview `/kalender` (`CalendarPage`: `TrainingCalendar` with `showStats` = "N trainingen in <maand>" + "N dagen getraind" via `monthStats` in `lib/calendarMonth.ts`, plus the week average of the shown month `monthWeekAverage` (trainings × 7 / days of the month; running month = days elapsed, min 7; none for a future month or 0 trainings; follows the month navigation); summary `from` = `/kalender`); the same calendar stays on Voortgang → Overzicht. Also shows a **deload suggestion** (`DeloadCard`, rule + thresholds in `lib/deload.ts`; snoozable for a week).
- **Viering "Oefening klaar"** (WP5): trigger = gemiddeld geschat 1RM over gewogen sets > vorige sessie (`lib/celebration.ts`, pure + tests; `lib/workoutSummary.ts` gebruikt dezelfde vergelijking voor de samenvatting). Banner + vergelijkingstabel (`ExerciseMoment`) zijn afgeleid van de sets; confetti/vuurwerk (`CelebrationEffects`) en trillen vuren op het moment dat een set wordt gelogd waarmee een oefening (ook een superset-lid dat niet in beeld is) klaar is en de trigger waar is (`finishedBetterThanLastTime` in `lib/celebration.ts`); geen replay na terugkeren naar een afgeronde oefening of na reload, en geen viering zonder vorige sessie. Instellingen `celebrationEnabled`/`celebrationVibrate`; reduced motion = geen effecten.
- **Jouw week** (`/week`, `WeekReviewPage`, lazy; `lib/weekReview.ts`, pure + tests, derived, no data model): review of the **running week** (Mon 00:00 .. Sun 23:59 local, `weekBounds` uses `setDate` so DST never shifts a day; `weekOf` optional = any day of another week, no selector; on Monday morning the running week is almost empty, a caller wanting "last week" passes `weekOf`). `weekReview({workouts, exercises, formula, now, weekOf?})` returns `{weekStart, weekEnd, partial, trainings, volume, records, strength, muscles}`; a block without content is `null` (the screen only shows blocks with content). Only completed, not-deleted workouts and the central set predicates count (warm-ups, tombstones out). trainings = count + `trainingConsistency` (avg, streak); volume = kg vs the week before (a running week vs the same point of last week; `deltaPct` null without a previous week); records = new best 1RM per exercise (only with earlier weighted sets) + `newRepRecords` over the week, `exerciseCount` = distinct exercises; strength = change of the strength index (26-week series, `weeklyStrengthIndex`) of this week vs the week before, null with a gap; muscles = trained groups (secondary half) + untrained global groups (detailed muscle ids count via their category). `weekReviewSummary(review)` = "Jouw week: 3 trainingen · volume +8% · 1 record · kracht +1,4%" (counts only, no weights/exercise/habit names, safe for a lock screen; empty parts left out; "Geen trainingen deze week" without trainings). No `Date.now()`, storage or React inside; the 1RM formulas live in the pure `lib/oneRM.ts` (re-exported by `hooks/useProgress`), so the push service worker bundles this chain without Dexie/React. Pure libs that the service worker bundles must never import a hook, Dexie (`db`) or React (`src/sw/bundle.test.ts` guards it). Home has a "Jouw week" link card above the stat tiles.
- **Consistentie** (`lib/consistency.ts`, pure + tests; one source for Home, the summary and the share link): `trainingConsistency(workouts, asOf, now)` over **all** completed, not-deleted trainings up to `asOf` (any schema + free): `streakWeeks` = consecutive ISO weeks with >= 1 training counted back from the week of `asOf` (an empty week is skipped only when it is the running week of `now`), `avgPerWeek` = trainings per week over the last 8 weeks (56 days) up to `asOf`, or over the whole weeks since the first training when that is shorter (`windowWeeks`, >= 1), 1 decimal. Summary: `asOf` = the training's `startedAt` (so an old training shows the streak it had then); Home: `currentConsistency` (`asOf` = now, or the newest training when that is later, e.g. clock skew between devices). Text: `12 weken op rij · gem. 3,2× per week (laatste 8 weken)`. `calculateStreak` was removed.
- **Samenvatting** (`WorkoutSummaryPage`, `lib/workoutSummary.ts`, pure + tests): hero met kop ("Je bent vooruitgegaan" alleen bij een PR of een oefening beter dan vorige keer, anders eerlijk "Training voltooid"), duur/sets/volume, volume-delta t.o.v. de vorige sessie van dezelfde schema(dag), streak, hoogtepunten, oefeningkaarten met vergelijking, spiergroep-volume. Alles vergeleken met *eerdere* trainingen. Na het afronden speelt dezelfde `CelebrationEffects` (+ trillen) eenmalig, alleen als er iets te vieren is: router-flag `justFinished` (alleen gezet als de live training de workout nog lopend zag, daarna direct gewist) + `completedAt` hooguit 5 min oud (`shouldPlayArrivalCelebration`), pas als `useSettingsState().loaded`.
- **Supersets**: consecutive exercises sharing a `supersetGroup` are trained alternating; linked in the schema editor, the Voorgestelde training, and during a live workout (also a free one) in the overview sheet ("Superset met vorige" / "Ontkoppelen" per row except the first; pure `setSupersetLink` / `isLinkedToPrevious` / `canLinkWithPrevious` in `lib/superset.ts`, written by `setExerciseSuperset` in `useWorkout`). Live rules: linking only when every member of the resulting group is untouched (no set logged or skipped; otherwise the button is hidden), joining a pair makes a group of three (pill view); unlinking is always allowed, splits the group at that exercise (the part below stays linked) and keeps all sets. Rest resolves after the round (the rest of the group's last member, also what the rust-balk adjusts). See `features/training/lib/superset.ts`; the live view of a pair is "Training E2" below.
- **Progressive overload**: hitting the top of the rep range on every set bumps the next session's suggested weight by one increment (per-exercise `weightStep` override, else the equipment/global step).
- **Epic 8**: Settings — 1RM formula, muscle detail level, workout density, per-equipment weight steps, rest timer + alert toggles + laterality×movement-type rest-defaults matrix; clear data, JSON export/import.

- **Habits** (`docs/plan.habit-tracker.md`, `docs/requirements.habit-tracker.md`): daily habits (on/off or counter) with flexible schedules (daily, every x days, weekdays, month days), streaks, heatmap, own tab (`/habits`) and a "today" card on the Dashboard. Tables `habits`/`habitLogs` (DB v16).
- **AI-coach** (`docs/plan.ai-coach.md`): step 1 readable schema JSON + import screen; step 2 "Kopieer voor AI" on the schema detail (`coachSummary` + `coachPrompt`, no raw sets, relative weeks) — copy/paste into an AI chat, answer pasted back via the import screen. Step 3 (direct Anthropic API call with a local API key) was built and then removed again; it is in git history (PR #3, `cb9f719`). Step 4 (reminder card) is not built.
- **Trainingsherinnering (lokaal, TODO 4a)**: optional (`AppSettings.reminderEnabled`/`reminderDays` (0 = Mon … 6 = Sun)/`reminderTime` `HH:MM`, optional fields, default off, travel in export/import/sync with the settings row; section "Herinnering" in Settings via `ReminderSettings`). Pure rule `shouldRemind` in `features/training/lib/reminders.ts` (no `Date.now()`/storage, local calendar of the passed `Date`s, so a server mirror in 4b can copy it): due on a chosen weekday once the time has passed, not when already trained today, not when `alreadyRemindedToday`. Text `reminderMessage`: "Vandaag: <schemadag> aan de beurt · N habits open". `ReminderCard` on Home evaluates it when the app is opened: shows a card and a local notification (`lib/localNotification.ts`, service worker registration first), once per day (`tracker.reminder.lastRemindedOn`). Permission is asked only when the switch is turned on. Without push it only appears when the app is opened.
- **Trainingsherinnering via Web Push (TODO 4b)** (`docs/plan.web-push.md`): per device switch "Pushmelding op dit apparaat" under the reminder in `ReminderSettings` (only with a backend). **Payload-less** push: nothing travels; the service worker builds the text from the local IndexedDB (see "Meldingstekst in de service worker (TODO 10)" below; `src/sw/pushSw.ts`, bundled to `push-sw.js` and pulled into the generated Workbox SW via `workbox.importScripts`, so precache and the `/s/` denylist are unchanged; tap focuses/opens the app). Client: `lib/pushSubscription.ts` (subscribe/unsubscribe/refresh on app start in `AuthContext`, unsubscribe before logout; states unsupported/unavailable/offline/off/on), pure `lib/pushReminder.ts` (UTC offset table for the coming 400 days, because the JSVM has no time zones; tests). Server: collection `push_subscriptions` (`user` cascade, `endpoint`, `utcOffsets`, `lastRemindedOn`; owner-only list/view/delete, writes only via `POST /api/tracker/push/subscribe|unsubscribe`, key via `GET /api/tracker/push/config`), cron `trainingReminders` every minute in `pb_hooks/reminders.pb.js`; pure `lib/reminderRules.js` (`reminderDue` = mirror of `shouldRemind`, keep them in step; push-service allowlist) and `lib/webPush.js` (ES256 VAPID JWT in plain JS with BigInt + RFC 6979, no payload encryption), both Node-tested. One attempt per device per local day, 404/410 removes the row. Off without valid env `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` (secrets; `node scripts/generate-vapid-keys.mjs`, see `server/README.md` "Push reminder"; optional `VAPID_SUBJECT`). With push on (flag + permission granted, `isPushReminderActive`) `ReminderCard` shows only the card (no second local notification); the flag is reconciled with the real browser subscription/permission/server key whenever the state is checked. Turning the reminder itself off keeps the subscription (the cron reads the synced setting). Subscribe sends `remindedToday`, so turning push on after today's card gives no second reminder today. The day is stored before sending (overlapping cron runs never push twice); allowlist = `fcm.googleapis.com`, `web.push.apple.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`.
- **Herinneringssoorten (TODO 8)** (`features/training/lib/reminderTypes.ts`, pure + tests, no `Date.now()`/storage/React/Dexie so the server (item 9) and service worker (item 10) can mirror/bundle it): four more kinds next to the training reminder, each its own switch + fixed time (+ weekday), all off by default, optional `AppSettings` fields (no Dexie version, travel in export/import/sync with the settings row; defaults via `normalizeReminderSettings`, weekday 0 = Mon … 6 = Sun, times local `HH:MM`): `habitsReminderEnabled/Time` (default 20:00), `weighReminderEnabled/Day/Time` (Mon 08:00), `streakReminderEnabled/Day/Time` (Fri 18:00), `weekReviewReminderEnabled/Day/Time` (Sun 19:00). One decision function `dueReminders({now, settings, lastRemindedOn, lastTrainedAt, openHabitsCount, weighedThisWeek, streakWeeks, trainedThisWeek})` returns the due `ReminderKind`s (`training` via `shouldRemind`, unchanged). Rules: habits = every day after the time while `openHabitsCount > 0`; weigh = chosen day, no weight in the running Mon-Sun week (`hasWeightInWeek`); streak = chosen day, `streakWeeks >= 2` counted back from the week *before* the running one (`streakFacts`, `MIN_STREAK_WEEKS`) and nothing trained this week; weekReview = chosen day, always. At most one per kind per local day (`lastRemindedOn[kind] === today`); weekly kinds only fire on their day, so also one per week. Device-local last-reminded per kind: `tracker.reminder.<kind>.lastRemindedOn` (`lib/reminderStorage.ts`, wiped by `clearAllData`). `MoreRemindersCard` on Home (next to `ReminderCard`) shows card + local notification when the app opens, not the notification when `isPushReminderActive()`; texts hold counts only (`habitsMessage`, `WEIGH_MESSAGE`, `streakMessage`, weekReview = `weekReviewSummary`, button to `/week`). Settings "Herinneringen" has one block per kind (`ReminderSettings`/`KindBlock`); the one push switch (4b) shows when any kind is on. Server push for the new kinds (TODO 9): the cron `trainingReminders` also runs `dueKinds` (`server/pb_hooks/lib/reminderRules.js`, CommonJS mirror of `dueReminders` incl. `isScheduledOn`/`isHabitDone`/`countOpenHabits`/`hasWeightInWeek`/`streakFacts`, Node-tested, keep in step) from the synced `settings` row and `workouts`/`habits`/`habit_logs`/`body_weights` (`lib/reminderFacts.js`, tombstones + archived habits skipped, local day/week via the device's UTC-offset table). **One push per device per run** for all due kinds (no payload; the service worker builds the text, TODO 10); each due kind is claimed for the local day before sending (training in `lastRemindedOn`, others in the JSON column `remindedKinds`, migration `1764600000_add_push_reminded_kinds.js`, additive); subscribe also sends `remindedKinds` (cards already shown today). Local check against a real PocketBase + fake push service: `PB_BIN=... node server/test/localPush.mjs` (see `server/README.md`).
- **Meldingstekst in de service worker (TODO 10)** (`docs/plan.web-push.md`): `src/sw/pushSw.ts` is bundled by the `pushServiceWorker()` plugin in `vite.config.ts` (esbuild IIFE via `src/sw/bundle.ts`, emitted as `dist/push-sw.js` ≈ 20 KB, precached; no `public/push-sw.js` any more; dev has no SW). On a push it reads the app's `TrackerDB` with **raw IndexedDB, read-only and without a version** (never upgrades or blocks Dexie; a missing database aborts the create, `onversionchange` closes) and calls the pure `buildReminderNotification` (`features/training/lib/reminderNotification.ts`, tests): `dueReminders` with the facts derived like the Home cards, one notification (title "Tracker", tag `tracker-reminder`), lead line by `KIND_PRIORITY` (training, streak, habits, weigh, weekReview) + " · en N meer" (habits is not counted again when training leads, its line already names them); `renotify: true` so a later push the same day is noticed; nothing due at `now` is re-checked 2 minutes later (`buildReminderNotificationWithGrace`, phone clock slightly behind the server's cron minute); texts = the card texts (`reminderMessage` with the next schema day, `habitsMessage`, `WEIGH_MESSAGE`, `streakMessage`, `weekReviewSummary`); tap opens `/week` when the week review leads, else the app (an open app window, never `/_/`, `/api/` or `/s/`, is focused and navigated; when navigating fails a new window opens). Fallback "Tracker · Er staat iets voor je klaar" when the database is missing/unreadable (5 s timeout) or nothing is due locally; every step is caught, no uncaught error. `lastRemindedOn` in the worker = its own database `tracker-push-sw` (store `shown`: kind → local day it last named; `PUSH_SW_SHOWN_DB` in `reminderTypes.ts`), so a later push the same day names only the new kinds; separate from the app's localStorage keys (the server dedupes per day/kind too); `clearAllData()` deletes it. The worker reads all workouts (rotation, streak and the week review's 26-week strength index need history).
- **Import/export**: JSON import revives `Date` fields and, in merge mode, remaps `schemaId`/`exerciseId`.
- **Training delen via deellink** (`docs/shared-workout-format.md` = contract, `docs/review.share-link.md` = security/privacy review): "Training delen" on the summary (`WorkoutShareSheet`) makes a **public link** `/s/<token>` (128-bit client-generated token) to a server-rendered HTML page with the summary; no login, Open Graph preview, `noindex`. A link is a **frozen snapshot** (`SharedWorkoutPayload` v1 from `lib/sharedWorkout.ts`; consistency travels as the optional `consistency` object, the legacy `streak` is no longer written but still accepted/rendered for old links, whitelist only: no user id/e-mail/notes/body weight/ids), valid 1–90 days (default 7, choices 1/3/7/14/30), revocable, max 50 active links per user. Server side (`server/`): collection `shared_workouts` (migration `1764400000_add_shared_workouts.js`, owner-only API rules, no public rules), create checks + cascade on workout delete/tombstone + daily cleanup cron (`pb_hooks/shareMaintenance.pb.js`, pure rules in `pb_hooks/lib/shareRules.js`), the public route (`pb_hooks/share.pb.js`, rendering in `pb_hooks/lib/sharePage.js`, all user text HTML-escaped, strict CSP). Hook libs are CommonJS and unit-tested in Node via `server/test/` (`loadHookLib.js`, included by `vitest.config.ts`). Without a backend (or offline / not logged in) the link action is disabled and the text share remains; sharing as an image was removed. The service worker must never answer `/s/…` with the app shell (`lib/swNavigation.ts`). `TRACKER_PUBLIC_URL` (optional, default `https://tracker.app.maartenveldink.nl`) sets the base URL in `og:url`. After a deploy a human must turn on PocketBase **rate limits** (a rule for `/s/`) and check **Trusted proxy** (see `server/README.md`).

## Redesign (design handoff)

Status: WP0-WP8 are done, plus Training B1 (PR #43) and D1U (unilateral) (see `docs/plan.redesign.md`; a11y/PWA review and open points in `docs/redesign-wp8-review.md`).

A visual makeover is planned in `docs/plan.redesign.md` (work packages WP0-WP8). Source of
truth for looks: `docs/design-handoff/` (`DESIGN.md`, `tokens/`, `screens/*.dc.html`, which
are readable specs and do not run). Rule: the repo wins for behaviour and data, the design
wins for looks. Conventions for redesigned screens:

- Use design tokens (Tailwind classes mapped to `tokens.css`), no loose hex values and no `slate-*` classes.
- Keep existing e2e labels/aria names, or update the Page Objects in the same PR.
- Never drop an existing feature (calendar, heatmap, goals, deload) without the owner deciding.
- No data model, sync or API changes unless a work package says so.
- Respect `prefers-reduced-motion`; fonts are self-hosted (`@fontsource-*`) for offline use.
- Colours: `danger` (light, for error text/icons, 8:1) vs `destructive` (solid fill of destructive buttons). There is no warning/success token: positive = `accent`, data/delta = `accent-2`.
- Accessibility (DESIGN §11): tap targets >= 44px (`h-touch`/`w-touch`), icon buttons need an `aria-label`, informational colour always comes with text, the rest end is announced once via an `aria-live` region, content max 560px (`max-w-column`) also for the bottom nav on wide screens, reduced motion via tokens + `index.css`.
- Pure logic from the design (training state machine, "better than last time" trigger = average estimated 1RM over weighted sets, derived stats) goes in `features/training/lib/` with Vitest tests.

## Training B1 (set registration)

The live screen follows `docs/design-handoff/screens/TrainingB1.dc.html`: bar with workout timer + list + pause + Afronden;
name, "Vorige keer", goal chip (and the superset chip); set dots (`set-row`, one per set,
`aria-pressed` = opened; unilateral exercises get the D1U zigzag instead, see below); set card for the opened set; Gedaan list (`done-row`) with the difference to the same set last
time (reps at the same weight, kg at another weight, "nieuw"; no 1RM, `--color-worse` for worse, always with arrow +
text); fixed bottom row with the rest ring (`rest-timer` while running, `rest-ring-idle` otherwise) + main button
("Set klaar" / "Opslaan" for an opened logged set / "Volgende oefening" / "Laatste oefening afronden"). Decisions (owner
not reachable, DESIGN §12 defaults): "Set verwijderen" is a muted text button under the card, only on the opened last,
not yet logged set; an opened logged set also offers "Set terugzetten" (undo completion). Skip/add exercises only via
the overview sheet. Notes, per-exercise rest and "Oefening overslaan" (same action as "Overslaan" in the overview sheet: open sets become skipped, logged sets stay, undo via "Terugzetten"; only while the exercise has open sets) stay as text buttons under the Gedaan list. Removing an exercise from a workout is only possible on the workout edit page.
**Verwachting uit het schema** (`lib/plannedReps.ts`, pure + tests): alleen in de set-kaart voor de geopende set (geen chip bovenin): `set-goal` "Doel 8–12" onder Herhalingen (`plannedReps`/`plannedRepsMax`) en `set-goal-weight` "Doel 60 kg" onder Gewicht (`plannedWeight`; niet bij 0/afwezig = bodyweight, dan blijft de regel leeg maar gereserveerd zodat de kolommen uitgelijnd blijven); zonder plan (vrije training) geen van beide.
**Verwachte reps** (`expectedReps` in `lib/setRegistration.ts`, via `openSetValues`): een open set waarvoor in deze training nog niets gelogd is, begint met de reps die de vorige sessie voorspelt bij het gewicht in de kaart (volgt het getypte gewicht zolang de reps niet zelf zijn aangepast), niet met de ondergrens van het doel: het beste geschatte 1RM (formule uit de instellingen) van de sets van vorige keer **die qua gewicht het dichtst bij** liggen, teruggerekend naar reps (afgerond, 1-30). Alleen het dichtstbijzijnde gewicht telt, want een 1RM van een veel zwaardere extra set extrapoleert slecht. Zonder gewogen sets vorige keer of zonder gewicht blijft het plan; latere sets nemen de laatst gelogde set over.
Supersets of two follow E2 (see "Training E2" below); larger groups keep the B1 view per member with the pill (B2 rejected).

**Rust-balk** (`TrainingE1.dc.html`, DESIGN §4/§6/§12 q17; `LiveRestBar`, pure rules in `lib/restBar.ts`): a tap on
the rest ring (running or idle, also "na R") swaps ring + main button for one full-width bar (`rest-bar`: − | "Rust"
+ time | +, step 15 s, minimum 15 s; deliberately no "Set klaar" next to it); there is no "+30 sec" any more. The bar
shows the remaining rest while resting, else the rest duration. − / + change the running rest (remaining and total)
and the session override `exerciseRest[exerciseId]` (page state, the same one the "Rust" text control under the
Gedaan list uses; never written to schema/Exercise/settings unless "Als standaard"), so the next "Set klaar" restarts
with the adjusted rest; another exercise keeps the normal resolution. The bar closes 3 s after the last tap, on a tap
on the time ("Klaar met rust instellen"), on a logged set and on switching exercise. Idle (no rest running) the tap on
the time is the "second tap" of §6: it closes the bar **and starts the rest by hand** (label "Klaar met rust instellen
en rust starten"); letting it close by itself only keeps the adjusted duration.

**Schuifbare set-rij** (`TrainingE1.dc.html`, DESIGN §4, §12 q15/q16; `LiveSetRowScroller`, shared by `LiveSetProgress`
and `LiveSideProgress`): fixed spacing (48 px button + 12 px line; zigzag step 46), never shrinking; a wider row scrolls
horizontally without a scrollbar, starting right-aligned (`dir="rtl"` scroller, `ltr` content with `min-width: 100%` and
22 px right padding). The fade mask (the only gradient) is per edge: an edge fades only while it hides something,
measured on scroll + `ResizeObserver` (`lib/setRow.ts`: `scrollEdges` reads the rtl `scrollLeft`, 0 at the right edge
and negative to the left; `setRowFadeMask`). Opening a set that is out of sight (Gedaan list, "Set klaar") scrolls it
to the centre (the centring of `scrollIntoView({ inline: 'center' })`, done with `scrollTo` on the scroller only so the page never jumps; smooth unless reduced motion; remounted per exercise via `key`). The plus dot is
always the last item: **there is no maximum number of sets** (owner decision; `MAX_SETS`/`canAddSet` removed,
`appendSet` in `liveTraining.ts`). The schema JSON import still caps `sets` at 20 (`schemaJson.ts`, unrelated).
**Gedaan list** (owner decision, deviates from "the last 3" in DESIGN §5): every logged set, Set 1 at the top and the
newest at the bottom, in its own scroll area (`done-list`, max `min(35vh, 220px)` ≈ 5 rows); it jumps to the bottom
only when an exercise is opened or a new set is logged (`doneListScrollToBottom`), so scrolling up to an older set is
not undone by other updates.
The previous live components `LiveStepper` and `LiveRestStrip` were replaced by B1 and removed; the "Zelfde als vorige"
button was removed before (PR #38; E3-19/SL-02 are void).

## Training D1U (unilateral set registration)

For an exercise whose sets are logged per side (`WorkoutSet.side`, from `Exercise.laterality === 'unilateral'` when
the workout is built) the live screen follows `docs/design-handoff/screens/TrainingD1U.dc.html`: B1, but the set dots
are a zigzag (`LiveSideProgress`, `side-dot` with `data-set`/`data-side`): one 28 px dot per side, left on the top row,
right on the bottom row, order L1 → R1 → L2 → R2, a line from centre to centre (accent when the part it leaves is
done), the plus dot on the top row at the end, 44 × 44 tap targets centred on the dots; a fixed `step` of 46 from a
24 px gutter (`zigzagLayout`), the row scrolls instead of shrinking (see "Schuifbare set-rij" below). Only the small
aria-hidden `L`/`R` labels at the start (they scroll along), no side switch (an `sr-only` line names the opened side). Data model unchanged: the design's set
`{weight, left, right}` is the stored left row + right row of the same logical set (weight stays per row).
Rules (pure, `lib/setRegistration.ts` + `afterSetLogged`): after the left part the right part starts with its values
(`openSetValues`, partner first); rest starts only once a part completes its set (after the right part, or the left
one if right was logged first) and never after the last set; every "Set klaar" ends a running rest (`restTimerAfterSetLogged`: restart with a new rest, else cleared, so also after a left part);
the idle ring shows "na R" (0:00 right after a rest ran out); the Gedaan list has one row per set with both sides
logged, `Set 1 · 20 kg · L 12 · R 12` (per-side weight when the sides differ), difference = sum of the reps
difference left + right at the same weight, else kg (DESIGN §12 q10), `nieuw` without a full previous set; the
overview counts a unilateral set once (`setProgress`). Bilateral exercises are exactly B1. Unilateral is set per
exercise (`Exercise.laterality`, Epic 1 toggle), so there is no extra switch (DESIGN §12 q9).
Known limitation (E2 does not cover it): a unilateral exercise inside a superset keeps the superset logic (members alternate per row, so
per side, and rest can start between L and R); supersets are not designed yet.

## Training E2 (superset pair)

A superset of exactly two members (`isSupersetPair`, neither unilateral) follows `docs/design-handoff/screens/TrainingE2.dc.html`
(`LiveSupersetProgress`, pure rules in `lib/supersetRegistration.ts`): one zigzag on the shared scroll row, A (first member) on
the top row and B on the bottom row, order A1 → B1 → A2 → B2, `A`/`B` in the gutter, the number in a dot is the round
(`superset-dot`, `data-set`/`data-part`/`data-shown`); a small grey "Superset" above the timer (`superset-label`), no pill. The
opened part's exercise is the current exercise, so name, "Vorige keer", goal, set card, notes and "Oefening overslaan" follow
it. Data model unchanged: round i = set i of A + set i of B, rounds = the longest set list; a member with fewer sets has an
**empty part** in the later rounds (no dot, no line of its own, the line runs on to the next existing part; never open/done).
Default opened part = the first unsettled part in zigzag order (`firstOpenPart`; the page derives the shown member from it unless
`selected` pins one, e.g. a dot tap or a jump from the overview). Logging uses `afterSetLogged`: after A no rest ("na B" on the
idle ring), after B rest (none after the very last part), the next round is prefilled per exercise (`openSetValues`). The plus
dot (`appendRound`, `addSupersetRound`) fills both members up to one round more (so empty parts are filled too) with each one's
last values and opens A of the new round. Gedaan: one row per finished round (`Set 3 · 140 × 8 · 45 × 12`, a missing/skipped part
is `—`), difference `roundDelta` (reps sum when no weight differs, else kg sum of the differing parts, `nieuw`); the row opens A
of that round (B when A has no logged part). "Set verwijderen" works per member on its last open set. Celebration stays per
exercise; the overview sheet still lists A and B as two rows with their A/B label (§12 q14 not redesigned). Not designed and
kept as before: groups of three or more (pill + per-member B1 view, alternating A → B → C) and a pair with a unilateral member
(pill + per-member D1U zigzag, members alternate per row, rest may start between L and R).

## Opwarmsets (warm-ups)

Text button **Opwarmen toevoegen** (under the Gedaan list, `WorkoutPage`) for a **compound** exercise (`Exercise.movementType`), only
before any set is logged/skipped, once, never unilateral or in a superset (`canAddWarmup`). `warmupSets(workingWeight, step, barWeight)`
(`lib/warmup.ts`, pure + tests): fixed default 50% × 8, 70% × 5, 85% × 3 of the working weight (set card weight, else the first
working set's weight/plan, else the heaviest set of last time), rounded to the exercise's weight step, nothing under the bar
(20 kg for `equipment === 'plates'`, else 0), nothing at/above the working weight, deduplicated, empty for bodyweight. No settings screen.
`withWarmupSets` puts them in front (`warmup: true`, `setNumber` = position, working sets without weight take the working weight).
Live: dots are dashed with "W" (aria "Opwarmen 1"), working sets are numbered from 1 (`logicalSetNumber`, `setDots`), the set card shows
`warmup-label` ("Opwarmen 1 · telt niet mee"), the Gedaan row reads `Opwarmen 1 · 50 kg × 8 · telt niet mee` (no comparison), the overview
`setProgress` and the primary button ignore them for counts; a logged warm-up starts **no rest** (`afterSetLogged`), does not carry its weight
to the next set and an open warm-up starts with its own weight (`openSetValues`); an opened unlogged warm-up can be removed
("Opwarmset verwijderen"). The previous-session reference index of a working set skips the warm-ups in front (`workingIndex`). An exercise
with only warm-ups logged is `skipped`, not `done`. Edit page shows "W" rows.

## Shared exercise card (Schema bewerken + Voorgestelde training)

Both screens render their exercise list with `ExerciseEditList` + `ExerciseEditCard` (`features/training/components/ExerciseEditCard.tsx`,
`data-testid="exercise-edit-card"`): superset members sit in one `superset-group` wrapper; collapsed (the default) a card shows
the number or superset letter, the name, the summary (`exerciseCardSummary`) and up/down/remove (`Omhoog`/`Omlaag`/`Verwijderen`);
the header button toggles `aria-expanded`. Only an **expanded** card shows the superset button (`Superset met vorige` /
`Superset ontkoppelen`, not on the first card), `Wissel oefening` (`SwapExerciseSheet`: similar exercises by primary
muscle via `findSimilarExercises`) and the fields. **One view for both screens**: `ExerciseFields` renders Sets, Reps,
Max reps, Startgewicht, Rust (`StepperRow`, 44 px; empty start weight/rest inherit: 1RM suggestion, exercise/settings
rest; step rules pure in `lib/exerciseFields.ts`, tests). The only per-screen difference is the optional `reason` line
(`Rug · 3/10 sets deze week`, visible collapsed too) on the suggestion. Swapping (also in Schema bewerken) keeps
sets/reps/max reps/rest/superset link and clears the start weight (it belonged to the other exercise). The suggestion
items are `SchemaExercise`s, so `repsMax`/`startWeight`/`restSeconds` go through `buildWorkoutExercises` into the workout
(then `seedHistoryWeights` as with a schema start). The old swipe-to-swap gesture on the suggestion was dropped
(it clashed with the tap-to-expand header).

## Schijvencalculator

Text button **Schijven** next to the weight in the set card (`LiveSetCard` `onShowPlates`, only for `Exercise.equipment === 'plates'`, not for dumbbells) opens `LivePlatesSheet`: "Per kant: 20 + 10 + 2,5" for the weight in the card (a total weight including the bar). `platesPerSide(target, bar, plates)` (`lib/plates.ts`, pure + tests): unlimited pairs of every size, fewest plates for the exact fill (DP, so also combinations greedy misses); when not loadable it returns the nearest achievable total (`achievable`, `exact: false`), a tie goes to the **lighter** weight; at/below the bar it is the bare bar (`belowBar`). Settings: `AppSettings.barWeight` (default 20, 0-50 in 2.5 steps) and `AppSettings.plates` (default 25, 20, 15, 10, 5, 2.5, 1.25; toggle chips, at least one stays on); both optional in the row (no Dexie version), defaults merged in `useSettingsState`; they travel in export/import/sync with the settings row. The warm-up bar weight uses `barWeight` too.

## Rest-time resolution

Effective rest between sets resolves specific→general (see `features/training/lib/restTime.ts`):
`SchemaExercise.restSeconds` → `Exercise.restTimerSeconds` → laterality×movement-type matrix (`AppSettings.restDefaults`, only when both known) → global `AppSettings.restTimerSeconds`. See `docs/refinement.rest-time.md`.

## Deploy (productie)

Live op https://tracker.app.maartenveldink.nl/ via `prod-cli` (skill `prodctl-deploy`). Eén
container (root-`Dockerfile`): PocketBase serveert de API én de gebouwde PWA op één origin
(`VITE_PB_URL=same-origin`). De PWA wordt in de Docker-build gemaakt; `dist/` hoeft niet gecommit.
Alleen gecommitte bestanden gaan mee.

```bash
prod-cli deploy --name tracker --domain app.maartenveldink.nl
```

Altijd dezelfde naam (een andere naam is een nieuwe app). Env/secrets zet een mens op de
beheerpagina: `PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD` (optioneel `TRACKER_ALLOW_SIGNUP=true`; voor de pushherinnering `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`, optioneel `VAPID_SUBJECT`, zie `server/README.md` "Push reminder").
**`/data` is het enige persistente pad op de server en bevat de database; het wordt alleen gekoppeld als de repo `data/.gitkeep` bevat (niet verwijderen)**, anders wist elke deploy de database; zie
`server/README.md`. Dagelijkse server-back-up: `server/pb_hooks/backup.pb.js` (cron 03:23 UTC, `$app.createBackup` naar `/data/backups`, laatste 14 `tracker_backup_*.zip` blijven; regels in `lib/backupRules.js`; mislukt = alleen loggen). Instellingen > Gegevens toont "Laatste server-back-up" via `GET /api/tracker/backup-status` (ingelogd, alleen tijdstip; `lib/serverBackup.ts`). Back-ups staan op dezelfde schijf als de database: kopieer ze af en toe weg. Restore-stappen: `server/README.md`. Reserve: JSON-export in de app + lokale kopieën.
Plan en requirements: `docs/plan.server-persistence.md`, `docs/requirements.server-persistence.md`.
Migraties in `server/pb_migrations/` draaien bij de eerstvolgende start op de **live** database: houd ze
additief en idempotent. De image-build op de productieserver faalde twee keer met `no space left on device`
(podman-opslag van de apps-gebruiker vol; de oude versie blijft dan live): dat is geen codefout, een mens
ruimt op (`podman system prune`) en daarna opnieuw deployen.

## Removed modules

The nutrition, weekly planner and Google Health integrations were removed. Their
Dexie stores are dropped in DB version 15; older `.version(n).stores(...)` blocks
keep the historical schema names so migrations still run.
