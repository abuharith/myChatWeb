/** Path of the static worker script served from `apps/web/public`. */
export const PUSH_WORKER_PATH = '/sw.js';

/** True when this browser can hold a push subscription at all. */
export function pushSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof Notification !== 'undefined'
  );
}

/**
 * Registers the worker if the browser has one. Registration is cheap and safe to
 * repeat: the browser keeps a single registration per scope.
 */
export async function registerPushWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!pushSupported()) return null;
  try {
    return await navigator.serviceWorker.register(PUSH_WORKER_PATH);
  } catch {
    return null;
  }
}

export async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    return registration ? await registration.pushManager.getSubscription() : null;
  } catch {
    return null;
  }
}

/**
 * VAPID public keys travel as URL-safe base64 without padding; the Push API
 * wants the raw bytes.
 */
export function urlBase64ToBytes(base64: string) {
  const padded = base64.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

/** How long the browser may spend reaching its push service before we give up. */
const SUBSCRIBE_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('The browser did not answer its push service in time.')),
      SUBSCRIBE_TIMEOUT_MS,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Reuses the device's subscription when it exists. A subscription made under
 * another server key cannot be reused, so that stale one is dropped first. A
 * browser that cannot reach its push service can leave the promise pending, so
 * every attempt has a deadline instead of spinning forever.
 */
export async function subscribeToPush(
  registration: ServiceWorkerRegistration,
  publicKey: string,
): Promise<PushSubscription> {
  const subscribe = () =>
    withTimeout(
      registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToBytes(publicKey),
      }),
    );

  const existing = await registration.pushManager.getSubscription();
  if (existing) return existing;

  try {
    return await subscribe();
  } catch (error) {
    const stale = await registration.pushManager.getSubscription();
    if (!stale) throw error;
    await stale.unsubscribe();
    return subscribe();
  }
}
