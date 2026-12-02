import { lazy, Suspense, useEffect } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { Layout } from './components/Layout';
import { ReloadPrompt } from './components/ReloadPrompt';
import { SchemaImportHandler } from './components/SchemaImportHandler';
import { useAuth } from './features/auth/AuthContext';
import { LoginPage } from './features/auth/LoginPage';
import { startSync } from './lib/sync';

// Core training pages — eager, this is the main flow
import { ExercisesPage } from './features/training/pages/ExercisesPage';
import { ExerciseDetailPage } from './features/training/pages/ExerciseDetailPage';
import { ExerciseFormPage } from './features/training/pages/ExerciseFormPage';
import { SchemasPage } from './features/training/pages/SchemasPage';
import { SchemaFormPage } from './features/training/pages/SchemaFormPage';
import { SchemaImportPage } from './features/training/pages/SchemaImportPage';
import { SchemaDetailPage } from './features/training/pages/SchemaDetailPage';
import { WorkoutPage } from './features/training/pages/WorkoutPage';
import { WorkoutEditPage } from './features/training/pages/WorkoutEditPage';
import { WorkoutSummaryPage } from './features/training/pages/WorkoutSummaryPage';
import { StartWorkoutPage } from './features/training/pages/StartWorkoutPage';
import { SuggestWorkoutPage } from './features/training/pages/SuggestWorkoutPage';
import { WorkoutHistoryPage } from './features/training/pages/WorkoutHistoryPage';
import { HabitsPage } from './features/habits/pages/HabitsPage';
import { HabitFormPage } from './features/habits/pages/HabitFormPage';
import { HabitDetailPage } from './features/habits/pages/HabitDetailPage';
import { SettingsPage } from './pages/SettingsPage';
import { CalendarPage } from './features/training/pages/CalendarPage';
import { DashboardPage } from './pages/DashboardPage';

const WeekReviewPage = lazy(() => import('./features/training/pages/WeekReviewPage').then(m => ({ default: m.WeekReviewPage })));
// Progress is lazy-loaded so recharts stays out of the initial bundle.
const ProgressPage = lazy(() => import('./features/training/pages/ProgressPage').then(m => ({ default: m.ProgressPage })));

export function App() {
  const { mode } = useAuth();

  // Start the sync engine only when signed in (and stop it on sign-out / local).
  useEffect(() => {
    if (mode !== 'authed') return;
    return startSync();
  }, [mode]);

  // The login screen only appears when a backend is configured and the user
  // hasn't signed in or chosen to continue locally. In `local` mode (no backend,
  // or "continue without account") the app runs fully on IndexedDB. An expired
  // token never gates the app either — see the auth design.
  if (mode === 'needs-login') return <LoginPage />;

  return (
    <Suspense fallback={<div className="min-h-screen" />}>
      <Routes>
        {/* Workout pages have their own minimal layout */}
        <Route path="/workout/:id" element={<WorkoutPage />} />
        <Route path="/workout/:id/edit" element={<WorkoutEditPage />} />
        <Route path="/workout/:id/summary" element={<WorkoutSummaryPage />} />
        <Route path="/start/suggestion" element={<SuggestWorkoutPage />} />

        {/* Standard pages with nav layout */}
        <Route element={<Layout />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/exercises" element={<ExercisesPage />} />
          <Route path="/exercises/new" element={<ExerciseFormPage />} />
          <Route path="/exercises/:id" element={<ExerciseDetailPage />} />
          <Route path="/exercises/:id/edit" element={<ExerciseFormPage />} />
          <Route path="/schemas" element={<SchemasPage />} />
          <Route path="/schemas/new" element={<SchemaFormPage />} />
          <Route path="/schemas/import" element={<SchemaImportPage />} />
          <Route path="/schemas/:id" element={<SchemaDetailPage />} />
          <Route path="/schemas/:id/edit" element={<SchemaFormPage />} />
          <Route path="/start" element={<StartWorkoutPage />} />
          <Route path="/start/history" element={<WorkoutHistoryPage />} />
          <Route path="/habits" element={<HabitsPage />} />
          <Route path="/habits/new" element={<HabitFormPage />} />
          <Route path="/habits/:id" element={<HabitDetailPage />} />
          <Route path="/habits/:id/edit" element={<HabitFormPage />} />
          <Route path="/kalender" element={<CalendarPage />} />
          <Route path="/week" element={<WeekReviewPage />} />
          <Route path="/progress" element={<ProgressPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/start" replace />} />
        </Route>
      </Routes>
      <SchemaImportHandler />
      <ReloadPrompt />
    </Suspense>
  );
}
