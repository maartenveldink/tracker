import { test, expect } from '../fixtures/app';

const A = 'Barbell Bench Press';

test.describe('Training delen (summary)', () => {
  // CI has no backend (no VITE_PB_URL): the share link is disabled with an
  // explanation, the text share still works and the image option is gone.
  test('without a server the link is disabled and text sharing still works', async ({
    startWorkout,
    workout,
    summary,
  }) => {
    await startWorkout.goto();
    await startWorkout.startFree();
    await workout.addExercise(A);
    await workout.completeActiveSet(60, 10);
    await workout.finish();

    await summary.openShare();
    await expect(summary.createLinkButton).toBeDisabled();
    await expect(summary.linkUnavailable).toContainText('alleen met een server');
    await expect(summary.shareSheet.getByRole('button', { name: /Afbeelding/ })).toHaveCount(0);

    const text = await summary.shareAsText();
    expect(text).toContain('Vrije training');
    expect(text).toContain(`${A}: 60×10`);
    await expect(summary.shareSheet).toBeHidden();
  });
});
