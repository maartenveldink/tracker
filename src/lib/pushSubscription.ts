/**
 * Training reminder via Web Push (TODO 4b, docs/plan.web-push.md): subscribes this
 * browser and registers the subscription with the server (`server/pb_hooks/reminders.pb.js`).
 * Per device: the reminder settings themselves sync, a push subscription does not.
 * The push carries no data; the service worker (`src/sw/pushSw.ts`) builds the text from local data.
 *
 * The local flag `tracker.reminder.push` (`reminderStorage.ts`) is reconciled with the real
 * state (browser subscription, permission, server key) whenever it is checked, so the in-app
 * reminder never stays silent because of a stale flag.
 */
import { backendConfigured, pb } from './pb';
import { notificationPermission, requestNotificationPermission } from './localNotification';
import { isPushReminderOn, setPushReminderOn, wasRemindedToday, kindsRemindedToday } from './reminderStorage';
import { base64UrlToBytes, bytesToBase64Url, utcOffsetTable } from './pushReminder';

/**
 * - `unsupported`: no service worker / Push API (e.g. iPhone outside the home-screen app)
 * - `unavailable`: the server has no VAPID keys (push switched off there)
 * - `offline`: not signed in or the server cannot be reached right now
 * - `off` / `on`: this device has no / an active push subscription
 */
export type PushState = 'unsupported' | 'unavailable' | 'offline' | 'off' | 'on';
export type EnableResult = 'on' | 'denied' | 'unsupported' | 'unavailable' | 'offline' | 'failed';

/** Server calls never block the UI (or logout) on a half-dead network. */
const REQUEST_TIMEOUT_MS = 8000;

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    typeof Notification !== 'undefined'
  );
}

/** Push is on for this device as far as the app can tell without the network. */
export function isPushReminderActive(): boolean {
  return isPushReminderOn() && notificationPermission() === 'granted';
}

async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  try {
    return await navigator.serviceWorker.getRegistration();
  } catch {
    return undefined;
  }
}

async function currentSubscription(reg: ServiceWorkerRegistration | undefined): Promise<PushSubscription | null> {
  if (!reg) return null;
  try {
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

/** Server public key; null = push off on the server; undefined = not reachable / not signed in. */
async function fetchPublicKey(): Promise<string | null | undefined> {
  if (!backendConfigured()) return undefined;
  try {
    if (!pb.authStore.isValid) return undefined;
    const body = (await pb.send('/api/tracker/push/config', {
      method: 'GET',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })) as { publicKey?: unknown };
    return typeof body.publicKey === 'string' && body.publicKey ? body.publicKey : null;
  } catch {
    return undefined;
  }
}

async function register(sub: PushSubscription): Promise<void> {
  await pb.send('/api/tracker/push/subscribe', {
    method: 'POST',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    body: { endpoint: sub.endpoint, utcOffsets: utcOffsetTable(Date.now()), remindedToday: wasRemindedToday(), remindedKinds: kindsRemindedToday() },
  });
}

function sameKey(sub: PushSubscription, publicKey: string): boolean {
  const key = sub.options.applicationServerKey;
  return key != null && bytesToBase64Url(new Uint8Array(key)) === publicKey;
}

/** Existing subscription for this key, or a new one (an old one for another key is dropped). */
async function subscribe(reg: ServiceWorkerRegistration, publicKey: string): Promise<PushSubscription> {
  const existing = await reg.pushManager.getSubscription();
  if (existing && sameKey(existing, publicKey)) return existing;
  if (existing) await existing.unsubscribe().catch(() => false);
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) });
}

export async function getPushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  const reg = await registration();
  if (!reg) return 'unsupported';
  if (isPushReminderOn() && notificationPermission() !== 'granted') setPushReminderOn(false);
  const key = await fetchPublicKey();
  if (key === null) {
    setPushReminderOn(false);
    return 'unavailable';
  }
  if (key === undefined) return 'offline';
  if (!isPushReminderOn()) return 'off';
  const sub = await currentSubscription(reg);
  if (!sub || !sameKey(sub, key)) {
    setPushReminderOn(false);
    return 'off';
  }
  return 'on';
}

/** Turns push on for this device. Call on a user gesture (asks notification permission). */
export async function enablePush(): Promise<EnableResult> {
  if (!pushSupported()) return 'unsupported';
  const reg = await registration();
  if (!reg) return 'unsupported';
  const permission = await requestNotificationPermission();
  if (permission !== 'granted') return permission === 'unsupported' ? 'unsupported' : 'denied';
  const key = await fetchPublicKey();
  if (key === undefined) return 'offline';
  if (key === null) return 'unavailable';
  try {
    await register(await subscribe(reg, key));
    setPushReminderOn(true);
    return 'on';
  } catch {
    return 'failed';
  }
}

/**
 * Turns push off for this device: server row first (needs the session), then the browser.
 * Never hangs: the server call has a timeout; offline, the row answers 404/410 on the next
 * push and the cron removes it.
 */
export async function disablePush(): Promise<void> {
  setPushReminderOn(false);
  if (!pushSupported()) return;
  const sub = await currentSubscription(await registration());
  if (!sub) return;
  if (backendConfigured() && pb.authStore.isValid) {
    try {
      await pb.send('/api/tracker/push/unsubscribe', {
        method: 'POST',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        body: { endpoint: sub.endpoint },
      });
    } catch {
      // offline: see above
    }
  }
  await sub.unsubscribe().catch(() => false);
}

/**
 * On app start (signed in): re-sends the subscription so the server has a fresh offset
 * table (DST, travel) and the current account; resubscribes when the server key changed.
 * Clears the flag when push can no longer work (permission gone, server switched off).
 */
export async function refreshPushSubscription(): Promise<void> {
  if (!isPushReminderOn() || !pushSupported()) return;
  if (notificationPermission() !== 'granted') {
    setPushReminderOn(false);
    return;
  }
  const reg = await registration();
  if (!reg) return;
  const key = await fetchPublicKey();
  if (key === undefined) return; // offline: next start
  if (key === null) {
    setPushReminderOn(false);
    return;
  }
  try {
    await register(await subscribe(reg, key));
  } catch {
    // offline or the push service refused: the flag stays only while a subscription exists
    if (!(await currentSubscription(reg))) setPushReminderOn(false);
  }
}
