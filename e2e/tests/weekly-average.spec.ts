import { test, expect } from '../fixtures/app';
import { seedTraining, type SeedWorkout } from '../fixtures/seedTraining';
import { fixDate } from '../fixtures/fixedDate';

const BENCH = 'Barbell Bench Press';
const workout = (daysAgo: number): SeedWorkout => ({
  daysAgo,
  exercises: [{ name: BENCH, sets: [{ reps: 8, weight: 50 }] }],
});

test.describe('Weekgemiddelde chart', () => {
  // Pinned to Saturday 7 Nov 2026, 12:00 local.
  test.beforeEach(async ({ page }) => {
    await fixDate(page, '2026-11-07T12:00:00');
  });

  test('shows the chart with period chips and switches period', async ({ progress, page }) => {
    await progress.goto();
    await seedTraining(page, { workouts: [workout(0), workout(2), workout(40)] });
    await progress.goto();
    await progress.openTab('Overzicht');

    await expect(progress.weeklyAverageChart).toBeVisible();
    // Default: 6 months, the running month is flagged.
    await expect(progress.weeklyAverageSummary).toHaveCount(6);
    await expect(progress.weeklyAverageSummary.last()).toContainText('november (t/m vandaag): gemiddeld');
    await expect(progress.weeklyAverageSummary.last()).toContainText('(6 maanden)');

    await progress.weeklyAveragePeriod('12 mnd').click();
    await expect(progress.weeklyAverageSummary).toHaveCount(12);
    await progress.weeklyAveragePeriod('3 mnd').click();
    await expect(progress.weeklyAverageSummary).toHaveCount(3);
    await expect(progress.weeklyAveragePeriod('3 mnd')).toHaveAttribute('aria-pressed', 'true');
  });

  test('tapping a bar shows a readable tooltip and no focus rectangle', async ({ progress, page }) => {
    await progress.goto();
    await seedTraining(page, { workouts: [workout(0), workout(2), workout(40)] });
    await progress.goto();
    await progress.openTab('Overzicht');

    const chart = progress.weeklyAverageChart;
    await chart.locator('.recharts-bar-rectangle').last().click();
    const item = chart.locator('.recharts-tooltip-item').first();
    await expect(item).toBeVisible();
    const itemColor = await item.evaluate(el => getComputedStyle(el).color);
    const bg = await chart.locator('.recharts-default-tooltip').evaluate(el => getComputedStyle(el).backgroundColor);
    expect(itemColor).not.toBe(bg);
    expect(itemColor).not.toBe('rgb(0, 0, 0)');
    // No outlined element inside the chart (browser focus rectangle over the plot).
    const outlined = await chart.evaluate(root =>
      [...root.querySelectorAll<HTMLElement | SVGElement>('*')].filter(el => {
        const cs = getComputedStyle(el);
        return cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
      }).length,
    );
    expect(outlined).toBe(0);
  });

  test('shows an empty state without trainings', async ({ progress, page }) => {
    await progress.goto();
    await progress.openTab('Overzicht');
    await expect(page.getByText('Nog geen gelogde trainingen om het weekgemiddelde te tonen.')).toBeVisible();
  });

  test('the calendar page links to the trend', async ({ page }) => {
    await page.goto('/kalender');
    await page.getByRole('link', { name: 'Bekijk trend' }).click();
    await expect(page).toHaveURL(/\/progress\?tab=overview/);
  });
});
