import { test, expect } from '../fixtures/app';

const A = 'Barbell Bench Press';

/** Completes a one-set workout for exercise A so there is history to inspect. */
async function logOneWorkout(
  schemaEditor: import('../pages/SchemaEditorPage').SchemaEditorPage,
  startWorkout: import('../pages/StartWorkoutPage').StartWorkoutPage,
  workout: import('../pages/WorkoutPage').WorkoutPage,
  name: string,
) {
  await schemaEditor.gotoNew();
  await schemaEditor.setName(name);
  await schemaEditor.addExercise(A);
  await schemaEditor.save();
  await startWorkout.goto();
  await startWorkout.start(name);
  await workout.completeActiveSet(60, 10);
  await workout.finish();
}

/** Number of workout rows in IndexedDB, including tombstones. */
async function storedWorkoutCount(page: import('@playwright/test').Page): Promise<number> {
  return page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((resolve, reject) => {
      const req = indexedDB.open('TrackerDB');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const count = await new Promise<number>((resolve, reject) => {
      const req = db.transaction('workouts').objectStore('workouts').count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return count;
  });
}

test.describe('Progress & history', () => {
  test('a completed workout appears in the history and can be deleted', async ({
    schemaEditor,
    startWorkout,
    workout,
    history,
    page,
  }) => {
    await logOneWorkout(schemaEditor, startWorkout, workout, 'E2E History schema');

    await history.goto();
    await expect(history.entries).toHaveCount(1);

    await history.deleteFirst();
    await expect(history.entries).toHaveCount(0);

    // Without a backend (e2e runs without VITE_PB_URL) the row is really gone: no tombstone
    // with the old sets/notes stays behind in IndexedDB.
    await expect.poll(() => storedWorkoutCount(page)).toBe(0);
  });

  test('the records board lists a trained exercise', async ({
    schemaEditor,
    startWorkout,
    workout,
    progress,
    page,
  }) => {
    await logOneWorkout(schemaEditor, startWorkout, workout, 'E2E Records schema');

    await progress.goto();
    await progress.openTab('Overzicht'); // Records now lives under "Overzicht"
    await expect(page.getByText(A).first()).toBeVisible();
  });

  test('records a body weight on the weight tab', async ({ progress, page }) => {
    await progress.goto();
    await progress.openTab('Gewicht');
    await expect(page.getByText('Nog geen gewicht gelogd', { exact: false })).toBeVisible();

    await page.getByPlaceholder('kg').fill('80');
    await page.getByRole('button', { name: 'Opslaan' }).click();

    await expect(page.getByText('Nog geen gewicht gelogd', { exact: false })).toHaveCount(0);
  });

  test('the exercise history shows the rep records table after two sessions', async ({
    schemaEditor,
    startWorkout,
    workout,
    progress,
    page,
  }) => {
    await logOneWorkout(schemaEditor, startWorkout, workout, 'E2E RepRecords schema');
    await startWorkout.goto();
    await startWorkout.start('E2E RepRecords schema');
    await workout.completeActiveSet(70, 5);
    await workout.finish();

    await progress.goto();
    await progress.openExercise(A);
    const table = page.getByTestId('rep-records');
    await expect(table).toBeVisible();
    // 60 x 10 counts for 1..10 reps; 70 x 5 is heavier for 1, 3 and 5 reps.
    await expect(table.getByRole('row', { name: /^5×.*70 kg/ })).toBeVisible();
    await expect(table.getByRole('row', { name: /^10×.*60 kg/ })).toBeVisible();
    await expect(table.getByRole('row', { name: /^8×.*60 kg/ })).toBeVisible();
  });
});
