import { test, expect } from '../fixtures/app';

const BENCH = 'Barbell Bench Press';

test.describe('Opwarmsets', () => {
  test('warm-ups are logged but change neither the set count nor the volume of the summary', async ({
    schemaEditor,
    startWorkout,
    workout,
    summary,
    page,
  }) => {
    await schemaEditor.gotoNew();
    await schemaEditor.setName('E2E Opwarmen');
    await schemaEditor.addExercise(BENCH);
    await schemaEditor.save();

    await startWorkout.goto();
    await startWorkout.start('E2E Opwarmen');
    await expect(workout.currentTitle).toContainText(BENCH);
    const working = await workout.setDots.count();

    // The weight in the set card is the working weight the warm-ups are derived from.
    await workout.weightInput.fill('100');
    await workout.addWarmupButton.click();
    await expect(workout.setDots).toHaveCount(working + 3);
    await expect(workout.addWarmupButton).toHaveCount(0);
    await expect(workout.warmupLabel).toContainText('Opwarmen 1');
    await expect(workout.weightInput).toHaveValue('50');

    // A warm-up starts no (full) rest.
    await workout.logActiveReps(8);
    await expect(workout.restTimer).toHaveCount(0);
    await workout.logActiveReps(5);
    await workout.logActiveReps(3);
    await expect(workout.doneRows).toHaveCount(3);
    await expect(workout.doneRows.first()).toContainText('Opwarmen 1');

    // The first working set starts at the working weight, not at the warm-up weight.
    await expect(workout.warmupLabel).toHaveCount(0);
    await expect(workout.weightInput).toHaveValue('100');
    await workout.logActiveReps(5);
    for (let i = 1; i < working; i++) await workout.logActiveReps(5);
    await expect(workout.primaryButton).toHaveText('Laatste oefening afronden');

    await workout.finish();
    await expect(summary.statValue('Sets')).toHaveText(String(working));
    await expect(summary.statValue('Volume (kg)')).toHaveText(String(working * 500));
    await expect(page).toHaveURL(/\/summary$/);
  });
});
