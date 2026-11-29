import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bypassesAppShell } from './swNavigation';

describe('service worker navigation fallback', () => {
  it('leaves the share page, the API and the admin UI to the server', () => {
    expect(bypassesAppShell('/s/AbCdEfGhIjKlMnOpQrStUv')).toBe(true);
    expect(bypassesAppShell('/api/collections/workouts/records')).toBe(true);
    expect(bypassesAppShell('/_/')).toBe(true);
  });

  it('keeps app routes on the app shell, also ones starting with /s', () => {
    for (const path of ['/', '/settings', '/start', '/schemas/abc', '/s', '/workout/x/summary']) {
      expect(bypassesAppShell(path)).toBe(false);
    }
  });

  it('is the denylist the PWA build actually uses', () => {
    const config = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');
    expect(config).toMatch(/navigateFallbackDenylist:\s*NAVIGATE_FALLBACK_DENYLIST\b/);
    expect(config).toMatch(/import \{ NAVIGATE_FALLBACK_DENYLIST \} from '\.\/src\/lib\/swNavigation'/);
  });
});
