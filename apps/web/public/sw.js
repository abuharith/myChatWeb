/*
 * VoidLink service worker.
 *
 * It is shipped as plain JavaScript on purpose: the browser loads this file as
 * it is, so no build step touches it. Its only job is to show a notification
 * for a push message and to open the app when that notification is clicked.
 *
 * Notification images must be PNG: Chromium decodes them outside the page and
 * cannot render an SVG for a notification, so the crest would not appear.
 */

/** The app crest shown on the notification and in the status bar on Android. */
const NOTIFICATION_ICON = '/icons/icon-192.png';
const NOTIFICATION_BADGE = '/icons/badge-96.png';

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

/**
 * Network-only fetch handler for page navigations. The app keeps no offline
 * cache, but Chrome only offers the in-app install prompt when a service
 * worker answers fetch events. Other requests (assets, API, media) are left
 * to the browser so range requests and streams behave as before.
 */
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request));
});

/**
 * Sends the device zone when a push wakes the app while it is closed, so the
 * quiet-hours window moves to the new clock without anyone opening the app.
 * The payload names the subscription and carries its token; nothing here may
 * delay or break the notification, so a failure is ignored.
 */
async function reportZone(report) {
  if (!report || !report.subscriptionId || !report.token) return;
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!timeZone) return;
    await fetch('/v1/push/zone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscriptionId: report.subscriptionId,
        token: report.token,
        timeZone,
      }),
    });
  } catch {
    // Offline, or a zone this build does not know: the next start still syncs.
  }
}

self.addEventListener('push', (event) => {
  let payload = { title: 'VoidLink', body: 'You have a new message.' };
  if (event.data) {
    try {
      payload = { ...payload, ...event.data.json() };
    } catch {
      // A sender that does not speak JSON still gets its text shown.
      payload = { ...payload, body: event.data.text() };
    }
  }

  // A chat tag replaces the older notice for the same thread. Without
  // renotify that swap is silent: no sound and no vibration on the phone.
  const tag = payload.tag;
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(payload.title, {
        body: payload.body,
        icon: NOTIFICATION_ICON,
        badge: NOTIFICATION_BADGE,
        tag,
        renotify: Boolean(tag),
        data: { url: payload.url || '/' },
      }),
      reportZone(payload.report),
    ]),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of windows) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        await client.focus();
        await client.navigate(target).catch(() => {});
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
