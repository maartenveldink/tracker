/** Thin wrapper around the Notification API, used by the training reminder. */

export type NotifyPermission = 'granted' | 'denied' | 'default' | 'unsupported';

export function notificationPermission(): NotifyPermission {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

/** Asks for permission; call on a user gesture only (the reminder switch). */
export async function requestNotificationPermission(): Promise<NotifyPermission> {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/**
 * Shows a notification when permission is granted. Prefers the service worker
 * registration (works on installed Android PWAs, where `new Notification` throws).
 * Returns whether something was shown.
 */
export async function showLocalNotification(title: string, body: string): Promise<boolean> {
  if (notificationPermission() !== 'granted') return false;
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    if (reg) {
      await reg.showNotification(title, { body, tag: 'tracker-reminder', icon: '/pwa-192x192.png' });
      return true;
    }
    new Notification(title, { body, tag: 'tracker-reminder' });
    return true;
  } catch {
    return false;
  }
}
