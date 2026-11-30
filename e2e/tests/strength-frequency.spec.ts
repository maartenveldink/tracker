import { test, expect } from '../fixtures/app';
import { seedTraining, type SeedWorkout } from '../fixtures/seedTraining';
import { fixDate } from '../fixtures/fixedDate';

const BENCH = 'Barbell Bench Press';
const SQUAT = 'Barbell Back Squat';
const week = (weeksAgo: number): SeedWorkout => ({
  daysAgo: weeksAgo * 7 + 2,
  exercises: [
    { name: BENCH, sets: [{ reps: 5, weight: 60 + (6 - weeksAgo) * 2.5 }] },
    { name: SQUAT, sets: [{ reps: 5, weight: 80 + (6 - weeksAgo) * 5 }] },
  ],
});

test.describe('Krachtindex vs trainingen chart', () => {
  // Pinned to Saturday 7 Nov 2026, 12:00 local.
  test.beforeEach(async ({ page }) => {
    await fixDate(page, '2026-11-07T12:00:00');
  });

  test('shows the chart, the screen-reader table and the insight', async ({ progress, page }) => {
    await progress.goto();
    await seedTraining(page, { workouts: [6, 5, 4, 3, 2, 1].map(week) });
    await progress.goto();
    await progress.openTab('Overzicht');

    await expect(progress.strengthChart).toBeVisible();
    await expect(progress.strengthChart.getByText('sinds start')).toBeVisible();
    await expect(progress.strengthSummary).toHaveCount(26); // default 6 months
    await expect(progress.strengthSummary.last()).toContainText('lopende week');
    await expect(page.getByTestId('strength-frequency-insight')).toContainText('geen bewijs van oorzaak');
  });

  test('shows an empty state with too little data', async ({ progress }) => {
    await progress.goto();
    await progress.openTab('Overzicht');
    await expect(progress.strengthChart.getByTestId('strength-frequency-empty')).toHaveText(
      'Log minstens 4 weken om je trend te zien.',
    );
  });
});
