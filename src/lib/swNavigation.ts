/**
 * Navigations the service worker must never answer with the precached
 * `index.html` (Workbox `navigateFallbackDenylist`, used by `vite.config.ts`):
 * the PocketBase API (`/api/`), its admin UI (`/_/`) and the server-rendered
 * public share page (`/s/<token>`, see `docs/shared-workout-format.md` 4.3).
 * `/s/` includes the slash so a route such as `/settings` is not caught.
 */
export const NAVIGATE_FALLBACK_DENYLIST: RegExp[] = [/^\/api\//, /^\/_\//, /^\/s\//];

/** True when the service worker leaves a navigation to `pathname` to the network. */
export function bypassesAppShell(pathname: string): boolean {
  return NAVIGATE_FALLBACK_DENYLIST.some(re => re.test(pathname));
}
