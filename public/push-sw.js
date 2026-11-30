/* Push reminder (TODO 4b), imported into the generated Workbox service worker
 * (vite.config.ts `workbox.importScripts`). See docs/plan.web-push.md.
 *
 * The server sends a push WITHOUT payload: nothing about the user or the training
 * travels through the push service, so the text here is fixed and any data is ignored.
 * A tap focuses an open app window or opens the app (also for the local reminder of
 * src/lib/localNotification.ts, which uses the same tag).
 */
self.addEventListener('push', (event) => {
  const scope = self.registration.scope;
  event.waitUntil(
    self.registration.showNotification('Tracker', {
      body: 'Tijd om te trainen',
      tag: 'tracker-reminder',
      icon: new URL('pwa-192x192.png', scope).href,
      data: { url: scope },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const scope = self.registration.scope;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (client.url.startsWith(scope) && 'focus' in client) return client.focus();
      }
      return self.clients.openWindow(scope);
    })(),
  );
});
