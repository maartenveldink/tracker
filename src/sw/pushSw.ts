/**
 * Push reminder handlers (TODO 4b + 10), bundled by `vite.config.ts` (plugin `pushServiceWorker`,
 * esbuild, IIFE) into `dist/push-sw.js` and pulled into the generated Workbox service worker via
 * `workbox.importScripts`, so precache and the `/s/` navigate denylist stay as they are.
 * See docs/plan.web-push.md "Meldingstekst uit lokale gegevens (TODO 10)".
 *
 * The server sends a push WITHOUT payload when a reminder kind is due. This worker reads the
 * app's IndexedDB (raw, read-only: it never opens it with a version, so it can never upgrade or
 * block the app's Dexie schema) and builds the text with the same pure rules as the app
 * (`buildReminderNotification`). Anything that goes wrong (database missing/unreadable, timeout,
 * nothing due locally) shows the fixed fallback: a push must always show a notification.
 *
 * Keep this file free of React, Dexie, DOM, `window` and `localStorage` (a test checks the bundle).
 */
import type { AppSettings, BodyWeightEntry, Exercise, Habit, HabitLog, TrainingSchema, Workout } from '../db/index';
import {
  NOTIFICATION_TAG,
  buildReminderNotificationWithGrace,
  fallbackNotification,
  type ReminderData,
  type ReminderNotification,
} from '../features/training/lib/reminderNotification';
import { PUSH_SW_SHOWN_DB, localDayKey, type ReminderKind } from '../features/training/lib/reminderTypes';
import { bypassesAppShell } from '../lib/swNavigation';

// Minimal service worker types (the project's tsconfig has the DOM lib, not WebWorker).
interface SWNotification {
  data?: { url?: string } | null;
  close(): void;
}
interface SWWindowClient {
  url: string;
  focus(): Promise<unknown>;
  navigate?(url: string): Promise<unknown>;
}
interface SWExtendableEvent {
  waitUntil(p: Promise<unknown>): void;
}
interface SWScope {
  registration: {
    scope: string;
    showNotification(
      title: string,
      options: { body: string; tag: string; renotify: boolean; icon: string; data: { url: string } },
    ): Promise<void>;
  };
  clients: {
    matchAll(o: { type: 'window'; includeUncontrolled: boolean }): Promise<SWWindowClient[]>;
    openWindow(url: string): Promise<unknown>;
  };
  addEventListener(type: 'push', fn: (e: SWExtendableEvent) => void): void;
  addEventListener(type: 'notificationclick', fn: (e: SWExtendableEvent & { notification: SWNotification }) => void): void;
}
declare const self: SWScope;

/** Dexie database name of the app (`src/db/index.ts`, `super('TrackerDB')`). */
const APP_DB = 'TrackerDB';
const SHOWN_STORE = 'shown';
/** Give up on IndexedDB after this long and show the fallback (the push event must finish). */
const READ_TIMEOUT_MS = 5000;

function promisify<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Opens the app database WITHOUT a version: it opens at whatever version the app made. If it
 * does not exist yet the open would create it (version 1) and confuse Dexie later, so that
 * upgrade is aborted and the read fails (→ fallback text).
 */
function openAppDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(APP_DB);
    req.onupgradeneeded = () => {
      req.transaction?.abort();
    };
    req.onsuccess = () => {
      const db = req.result;
      // Never stand in the way of an app upgrade.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error('open failed'));
  });
}

async function readAppData(): Promise<ReminderData> {
  const db = await openAppDb();
  try {
    const want = ['settings', 'workouts', 'exercises', 'schemas', 'habits', 'habitLogs', 'bodyWeights'];
    const names = want.filter(n => db.objectStoreNames.contains(n));
    if (!names.includes('settings')) throw new Error('no settings store');
    const tx = db.transaction(names, 'readonly');
    const all = <T>(name: string): Promise<T[]> =>
      names.includes(name) ? promisify(tx.objectStore(name).getAll() as IDBRequest<T[]>) : Promise.resolve([]);
    const [settings, workouts, exercises, schemas, habits, habitLogs, bodyWeights] = await Promise.all([
      promisify(tx.objectStore('settings').get(1) as IDBRequest<AppSettings | undefined>),
      all<Workout>('workouts'),
      all<Exercise>('exercises'),
      all<TrainingSchema>('schemas'),
      all<Habit>('habits'),
      all<HabitLog>('habitLogs'),
      all<BodyWeightEntry>('bodyWeights'),
    ]);
    return { settings, workouts, exercises, schemas, habits, habitLogs, bodyWeights };
  } finally {
    db.close();
  }
}

function openShownDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(PUSH_SW_SHOWN_DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(SHOWN_STORE)) req.result.createObjectStore(SHOWN_STORE);
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close(); // let clearAllData() delete it
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error('open failed'));
  });
}

/** Local day per kind this worker last showed; empty when unreadable (the server dedupes per day anyway). */
async function readShown(): Promise<Partial<Record<ReminderKind, string>>> {
  try {
    const db = await openShownDb();
    try {
      const tx = db.transaction(SHOWN_STORE, 'readonly');
      const store = tx.objectStore(SHOWN_STORE);
      const [keys, values] = await Promise.all([promisify(store.getAllKeys()), promisify(store.getAll())]);
      const out: Partial<Record<ReminderKind, string>> = {};
      keys.forEach((k, i) => {
        if (typeof k === 'string' && typeof values[i] === 'string') out[k as ReminderKind] = values[i] as string;
      });
      return out;
    } finally {
      db.close();
    }
  } catch {
    return {};
  }
}

async function markShown(kinds: readonly ReminderKind[], day: string): Promise<void> {
  if (kinds.length === 0) return;
  try {
    const db = await openShownDb();
    try {
      const tx = db.transaction(SHOWN_STORE, 'readwrite');
      for (const k of kinds) tx.objectStore(SHOWN_STORE).put(day, k);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  } catch {
    // Not stored: at worst the same kind is named again on a later push today.
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      v => {
        clearTimeout(t);
        resolve(v);
      },
      e => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

async function notificationForNow(now: Date): Promise<ReminderNotification> {
  try {
    const [data, shown] = await withTimeout(Promise.all([readAppData(), readShown()]), READ_TIMEOUT_MS);
    return buildReminderNotificationWithGrace({ ...data, now, lastRemindedOn: shown });
  } catch {
    return fallbackNotification();
  }
}

async function onPush(): Promise<void> {
  const scope = self.registration.scope;
  const icon = new URL('pwa-192x192.png', scope).href;
  let n: ReminderNotification = fallbackNotification();
  const now = new Date();
  try {
    n = await notificationForNow(now);
  } catch {
    n = fallbackNotification();
  }
  // Resolve the route against the scope so a BASE_PATH deployment opens the right page.
  const url = new URL(n.path.replace(/^\//, ''), scope).href;
  try {
    // renotify: a second push the same day (another kind) replaces the first one audibly.
    await self.registration.showNotification(n.title, { body: n.body, tag: NOTIFICATION_TAG, renotify: true, icon, data: { url } });
  } catch {
    // Last resort: the fixed text without extras.
    const f = fallbackNotification();
    await self.registration
      .showNotification(f.title, { body: f.body, tag: NOTIFICATION_TAG, renotify: true, icon, data: { url: scope } })
      .catch(() => undefined);
    return;
  }
  await markShown(n.kinds, localDayKey(now));
}

self.addEventListener('push', event => {
  event.waitUntil(onPush().catch(() => undefined));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const scope = self.registration.scope;
  const data = event.notification.data;
  const url = data && typeof data.url === 'string' && data.url.startsWith(scope) ? data.url : scope;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // Only app windows: not the PocketBase admin (/_/), the API or a public share page (/s/).
      const app = windows.find(c => c.url.startsWith(scope) && !bypassesAppShell(new URL(c.url).pathname));
      if (app) {
        if (url === scope || app.url === url) {
          await app.focus();
          return;
        }
        // navigate() only works for windows this worker controls; otherwise open a new one.
        const moved = app.navigate ? await app.navigate(url).then(() => true, () => false) : false;
        if (moved) {
          await app.focus().catch(() => undefined);
          return;
        }
      }
      await self.clients.openWindow(url);
    })().catch(() => undefined),
  );
});
