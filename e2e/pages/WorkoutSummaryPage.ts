import { expect, type Locator, type Page } from '@playwright/test';

/** The workout summary (`/workout/:id/summary`) and its "Training delen" sheet. */
export class WorkoutSummaryPage {
  constructor(private readonly page: Page) {}

  /** The value of a stat tile ("Sets", "Volume (kg)", "Duur"). */
  statValue(label: string): Locator {
    return this.page.getByText(label, { exact: true }).locator('xpath=preceding-sibling::p[1]');
  }

  get shareButton(): Locator {
    return this.page.getByRole('button', { name: 'Training delen' });
  }

  get shareSheet(): Locator {
    return this.page.getByRole('dialog', { name: 'Training delen' });
  }

  get createLinkButton(): Locator {
    return this.shareSheet.getByRole('button', { name: 'Deellink maken' });
  }

  /** The explanation shown when no link can be made (no server, not logged in, offline). */
  get linkUnavailable(): Locator {
    return this.shareSheet.getByTestId('share-link-unavailable');
  }

  get shareTextButton(): Locator {
    return this.shareSheet.getByRole('button', { name: 'Als tekst delen' });
  }

  async openShare(): Promise<void> {
    await this.shareButton.click();
    await expect(this.shareSheet).toBeVisible();
  }

  /**
   * Shares as text and returns what the app copied. `navigator.share` is
   * removed so the clipboard fallback runs, and `clipboard.writeText` is
   * wrapped per page (the system clipboard is shared between parallel contexts).
   */
  async shareAsText(): Promise<string> {
    type Captured = { __copied?: string };
    await this.page.evaluate(() => {
      const w = window as unknown as Captured;
      w.__copied = undefined;
      Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
      navigator.clipboard.writeText = async (text: string) => {
        w.__copied = text;
      };
    });
    await this.shareTextButton.click();
    await expect
      .poll(() => this.page.evaluate(() => (window as unknown as Captured).__copied))
      .toBeTruthy();
    return this.page.evaluate(() => (window as unknown as Captured).__copied ?? '');
  }
}
