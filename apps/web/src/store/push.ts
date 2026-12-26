import { create } from 'zustand';
import type { PushKeyDTO, PushSubscriptionDTO, PushTestResultDTO } from '@voidlink/shared';
import { api, ApiError } from '../lib/api';
import {
  currentPushSubscription,
  pushSupported,
  registerPushWorker,
  subscribeToPush,
} from '../lib/push';

export type PushStatus =
  'unknown' | 'unsupported' | 'unconfigured' | 'off' | 'on' | 'denied';

interface PushState {
  status: PushStatus;
  busy: boolean;
  error: string | null;
  message: string | null;
  /** Re-reads the server switch, the permission and the device subscription. */
  refresh: () => Promise<void>;
  enable: () => Promise<void>;
  disable: () => Promise<void>;
  /** Drops this browser's subscription on sign-out: server row, then device. */
  detach: () => Promise<void>;
  /**
   * Ties this browser's push device to the account that just signed in. A device
   * left by another account is unsubscribed and its server row removed, so a
   * subscription belongs to one account at a time.
   */
  attachAccount: (userId: string) => Promise<void>;
  sendTest: () => Promise<void>;
  reset: () => void;
}

/** Account that turned push on for this browser. Not a secret; used to spot a switch. */
const PUSH_OWNER_KEY = 'voidlink.push-owner';

/** The signed-in account, so `enable` can record who owns the device. */
let accountId: string | null = null;

function readPushOwner(): string | null {
  try {
    return localStorage.getItem(PUSH_OWNER_KEY);
  } catch {
    return null;
  }
}

function writePushOwner(userId: string | null): void {
  try {
    if (userId) localStorage.setItem(PUSH_OWNER_KEY, userId);
    else localStorage.removeItem(PUSH_OWNER_KEY);
  } catch {
    // Storage can be refused in private mode; the device still works this session.
  }
}

function describe(error: unknown, fallback: string): string {
  if (error instanceof ApiError || error instanceof Error) return error.message;
  return fallback;
}

/**
 * Removes this browser's subscription on the server, then in the browser. The
 * server row goes first: dropping the device alone would leave a row it keeps
 * sending to until the push service reports it gone. No error escapes, because
 * this also runs on sign-out and must not keep the user in.
 */
async function dropDeviceSubscription(): Promise<void> {
  if (!pushSupported()) return;
  try {
    const subscription = await currentPushSubscription();
    if (!subscription) return;
    await api
      .delete('/v1/push/subscribe', { endpoint: subscription.endpoint })
      .catch(() => {});
    await subscription.unsubscribe().catch(() => {});
  } catch {
    // A browser that cannot reach its push service still signs out.
  }
}

const initialState = {
  status: 'unknown' as PushStatus,
  busy: false,
  error: null as string | null,
  message: null as string | null,
};

/**
 * Web Push for this device. The server can be switched off (no VAPID keys) or
 * the browser can refuse; both are shown instead of a button that cannot work.
 */
export const usePushStore = create<PushState>((set) => ({
  ...initialState,

  refresh: async () => {
    if (!pushSupported()) {
      set({ ...initialState, status: 'unsupported' });
      return;
    }
    try {
      const key = await api.get<PushKeyDTO>('/v1/push/key');
      if (!key.enabled || !key.publicKey) {
        set({ ...initialState, status: 'unconfigured' });
        return;
      }
      if (await currentPushSubscription()) {
        set({ ...initialState, status: 'on' });
        return;
      }
      set({
        ...initialState,
        status: Notification.permission === 'denied' ? 'denied' : 'off',
      });
    } catch (error) {
      set({
        ...initialState,
        status: 'off',
        error: describe(error, 'Could not ask the server about push notifications.'),
      });
    }
  },

  enable: async () => {
    set({ busy: true, error: null, message: null });
    try {
      const key = await api.get<PushKeyDTO>('/v1/push/key');
      if (!key.enabled || !key.publicKey) {
        set({ busy: false, status: 'unconfigured' });
        return;
      }

      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        set({
          busy: false,
          status: 'denied',
          error: 'The browser did not allow notifications for this site.',
        });
        return;
      }

      const registration = await registerPushWorker();
      if (!registration) {
        set({ busy: false, error: 'The service worker did not start.' });
        return;
      }

      const subscription = await subscribeToPush(registration, key.publicKey);
      const json = subscription.toJSON();
      const p256dh = json.keys?.p256dh;
      const auth = json.keys?.auth;
      if (!p256dh || !auth) {
        set({ busy: false, error: 'The browser did not give its push keys.' });
        return;
      }

      await api.post<{ subscription: PushSubscriptionDTO }>('/v1/push/subscribe', {
        endpoint: subscription.endpoint,
        keys: { p256dh, auth },
        userAgent: navigator.userAgent.slice(0, 512),
      });
      if (accountId) writePushOwner(accountId);
      set({
        busy: false,
        status: 'on',
        error: null,
        message: 'This device now gets push notifications.',
      });
    } catch (error) {
      set({
        busy: false,
        error: describe(error, 'Could not turn on push notifications.'),
      });
    }
  },

  disable: async () => {
    set({ busy: true, error: null, message: null });
    try {
      await dropDeviceSubscription();
      set({
        busy: false,
        status: 'off',
        error: null,
        message: 'This device no longer gets push notifications.',
      });
    } catch (error) {
      set({
        busy: false,
        error: describe(error, 'Could not turn off push notifications.'),
      });
    }
  },

  sendTest: async () => {
    set({ busy: true, error: null, message: null });
    try {
      const result = await api.post<PushTestResultDTO>('/v1/push/test');
      if (!result.enabled) {
        set({ busy: false, status: 'unconfigured' });
        return;
      }
      let message =
        result.sent > 0
          ? `Sent to ${result.sent} ${result.sent === 1 ? 'device' : 'devices'}.`
          : 'No subscribed device accepted the message.';
      if (result.removed > 0) {
        message += ` Removed ${result.removed} dead ${result.removed === 1 ? 'subscription' : 'subscriptions'}.`;
      }
      set({ busy: false, message });
    } catch (error) {
      set({ busy: false, error: describe(error, 'Could not send the test notification.') });
    }
  },

  detach: async () => {
    await dropDeviceSubscription();
    writePushOwner(null);
    accountId = null;
    set({ ...initialState });
  },

  attachAccount: async (userId) => {
    accountId = userId;
    if (!pushSupported()) return;
    const subscription = await currentPushSubscription();
    if (!subscription) {
      writePushOwner(null);
      return;
    }
    // The same account signing in again keeps its device. Any other owner (or
    // a device from before the owner was recorded) is dropped, server row first.
    if (readPushOwner() === userId) return;
    await dropDeviceSubscription();
    writePushOwner(null);
    set({ ...initialState, status: 'off' });
  },

  reset: () => {
    accountId = null;
    set({ ...initialState });
  },
}));
