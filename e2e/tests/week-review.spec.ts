import { test, expect } from '../fixtures/app';
import { seedTraining } from '../fixtures/seedTraining';
import { fixDate } from '../fixtures/fixedDate';

const BENCH = 'Barbell Bench Press';

test.describe('Jouw week', () => {
  // Pinned to Saturday 7 Nov 2026, 12:00 local (week Mon 2 Nov - Sun 8 Nov).
  test.beforeEach(async ({ page }) => {
    await fixDate(page, '2026-11-07T12:00:00');
  });

  test('renders the review of the running week with logged data, reachable from Home', async ({ page }) => {
    await page.goto('/');
    await seedTraining(page, {
      workouts: [
        { daysAgo: 8, exercises: [{ name: BENCH, sets: [{ reps: 5, weight: 60 }] }] },
        { daysAgo: 2, exercises: [{ name: BENCH, sets: [{ reps: 5, weight: 70 }] }] },
      ],
    });
    await page.goto('/');
    await page.getByRole('link', { name: 'Jouw week' }).click();

    await expect(page).toHaveURL(/\/week$/);
    await expect(page.getByTestId('week-summary')).toContainText('Jouw week: 1 training');
    await expect(page.getByTestId('week-summary')).toContainText('1 record');
    await expect(page.getByTestId('week-records')).toContainText(BENCH);
    await expect(page.getByTestId('week-volume')).toBeVisible();
    await expect(page.getByTestId('week-muscles')).toContainText('Borst');
  });

  test('shows an honest empty state without trainings this week', async ({ page }) => {
    await page.goto('/week');
    await expect(page.getByTestId('week-summary')).toHaveText('Geen trainingen deze week');
    await expect(page.getByTestId('week-volume')).toHaveCount(0);
  });
});
