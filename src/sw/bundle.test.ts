import { describe, expect, it } from 'vitest';
import { bundlePushSw } from './bundle';

describe('push service worker bundle', () => {
  it('pulls in no React, Dexie, hooks or other node_modules, and stays small', async () => {
    const { code, inputs } = await bundlePushSw();
    expect(inputs.some(i => i.includes('node_modules'))).toBe(false);
    expect(inputs.some(i => /\/hooks\/|\/components\/|\/pages\/|src\/db\/index\.ts/.test(i))).toBe(false);
    expect(inputs).toContain('src/features/training/lib/reminderNotification.ts');
    expect(code).not.toMatch(/localStorage|\bwindow\.|\bdocument\./);
    expect(code.length).toBeLessThan(40_000);
    // The behaviour the app relies on: same tag as the local reminder, fixed fallback text.
    expect(code).toContain('tracker-reminder');
    expect(code).toContain('Er staat iets voor je klaar');
  }, 20_000);
});
