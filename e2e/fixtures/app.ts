import { test as base } from '@playwright/test';
import { SchemaEditorPage } from '../pages/SchemaEditorPage';
import { SchemasPage } from '../pages/SchemasPage';
import { SchemaImportPage } from '../pages/SchemaImportPage';
import { SchemaDetailPage } from '../pages/SchemaDetailPage';
import { CoachCopyPage } from '../pages/CoachCopyPage';
import { ExercisesPage } from '../pages/ExercisesPage';
import { ExerciseFormPage } from '../pages/ExerciseFormPage';
import { StartWorkoutPage } from '../pages/StartWorkoutPage';
import { SuggestWorkoutPage } from '../pages/SuggestWorkoutPage';
import { WorkoutPage } from '../pages/WorkoutPage';
import { SettingsPage } from '../pages/SettingsPage';
import { DashboardPage } from '../pages/DashboardPage';
import { ProgressPage, WorkoutHistoryPage } from '../pages/ProgressPage';
import { HabitsPage } from '../pages/HabitsPage';
import { WorkoutSummaryPage } from '../pages/WorkoutSummaryPage';

/**
 * Custom fixtures that hand each test ready-made page objects. Because every
 * Playwright test runs in a fresh browser context, IndexedDB starts empty and
 * re-seeds the default exercises on first load — no manual cleanup needed.
 */
type AppFixtures = {
  exercises: ExercisesPage;
  exerciseForm: ExerciseFormPage;
  schemas: SchemasPage;
  schemaEditor: SchemaEditorPage;
  schemaDetail: SchemaDetailPage;
  schemaImport: SchemaImportPage;
  coachCopy: CoachCopyPage;
  startWorkout: StartWorkoutPage;
  suggest: SuggestWorkoutPage;
  workout: WorkoutPage;
  settings: SettingsPage;
  dashboard: DashboardPage;
  progress: ProgressPage;
  history: WorkoutHistoryPage;
  habits: HabitsPage;
  summary: WorkoutSummaryPage;
};

export const test = base.extend<AppFixtures>({
  // No backend is configured in e2e (no VITE_PB_URL), so the app runs in local
  // mode: no login gate, no sync — it drives the real app + IndexedDB directly.
  exercises: async ({ page }, use) => {
    await use(new ExercisesPage(page));
  },
  exerciseForm: async ({ page }, use) => {
    await use(new ExerciseFormPage(page));
  },
  schemas: async ({ page }, use) => {
    await use(new SchemasPage(page));
  },
  schemaEditor: async ({ page }, use) => {
    await use(new SchemaEditorPage(page));
  },
  schemaDetail: async ({ page }, use) => {
    await use(new SchemaDetailPage(page));
  },
  schemaImport: async ({ page }, use) => {
    await use(new SchemaImportPage(page));
  },
  coachCopy: async ({ page }, use) => {
    await use(new CoachCopyPage(page));
  },
  startWorkout: async ({ page }, use) => {
    await use(new StartWorkoutPage(page));
  },
  suggest: async ({ page }, use) => {
    await use(new SuggestWorkoutPage(page));
  },
  workout: async ({ page }, use) => {
    await use(new WorkoutPage(page));
  },
  settings: async ({ page }, use) => {
    await use(new SettingsPage(page));
  },
  dashboard: async ({ page }, use) => {
    await use(new DashboardPage(page));
  },
  progress: async ({ page }, use) => {
    await use(new ProgressPage(page));
  },
  history: async ({ page }, use) => {
    await use(new WorkoutHistoryPage(page));
  },
  habits: async ({ page }, use) => {
    await use(new HabitsPage(page));
  },
  summary: async ({ page }, use) => {
    await use(new WorkoutSummaryPage(page));
  },
});

export { expect } from '@playwright/test';
