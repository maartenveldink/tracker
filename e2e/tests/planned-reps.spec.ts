import { test, expect } from '../fixtures/app';

test.describe('Geplande reps in de live training', () => {
  test('toont doel-reps en doel-gewicht in de set-kaart', async ({ schemaImport, startWorkout, page }) => {
    await schemaImport.goto();
    await schemaImport.paste({
      name: 'Range Test',
      exercises: [
        { exercise: 'Barbell Bench Press', sets: 3, reps: 8, repsMax: 12, startWeight: 60 },
        { exercise: 'Pull-up', sets: 2, reps: 6 },
      ],
    });
    await schemaImport.importAndConfirm();

    await startWorkout.goto();
    await startWorkout.start('Range Test');
    await expect(page.getByTestId('planned-reps')).toHaveCount(0);
    await expect(page.getByTestId('set-goal-weight')).toHaveText('Doel 60 kg');
    await expect(page.getByTestId('set-goal')).toHaveText('Doel 8–12');
  });

  test('een vrije training toont geen verwachting', async ({ startWorkout, page }) => {
    await startWorkout.goto();
    await startWorkout.startFree();
    await expect(page.getByTestId('set-goal')).toHaveCount(0);
    await expect(page.getByTestId('set-goal-weight')).toHaveCount(0);
  });
});
