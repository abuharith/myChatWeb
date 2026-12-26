// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PushKeyDTO } from '@voidlink/shared';

const apiGet = vi.hoisted(() => vi.fn());
const apiPost = vi.hoisted(() => vi.fn());
const apiDelete = vi.hoisted(() => vi.fn());
const currentPushSubscription = vi.hoisted(() => vi.fn());
const subscribeToPush = vi.hoisted(() => vi.fn());
const registerPushWorker = vi.hoisted(() => vi.fn());
const pushSupported = vi.hoisted(() => vi.fn(() => true));

vi.mock('../lib/api', () => ({
  api: { get: apiGet, post: apiPost, patch: vi.fn(), delete: apiDelete },
  ApiError: class ApiError extends Error {},
}));

vi.mock('../lib/push', () => ({
  currentPushSubscription,
  subscribeToPush,
  registerPushWorker,
  pushSupported,
  PUSH_WORKER_PATH: '/sw.js',
}));

import { usePushStore } from './push';

const ENDPOINT = 'https://push.example.test/device';
const OWNER_KEY = 'voidlink.push-owner';
const PUBLIC_KEY = 'BOrVXzExampleKey';

function fakeSubscription() {
  return {
    endpoint: ENDPOINT,
    toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: 'browser-p256dh', auth: 'browser-auth' } }),
    unsubscribe: vi.fn().mockResolvedValue(true),
  };
}

describe('push belongs to one account per device', () => {
  beforeEach(() => {
    usePushStore.getState().reset();
    localStorage.clear();
    apiGet.mockReset();
    apiPost.mockReset();
    apiDelete.mockReset();
    currentPushSubscription.mockReset();
    subscribeToPush.mockReset();
    registerPushWorker.mockReset();
    pushSupported.mockReturnValue(true);
    apiPost.mockResolvedValue({ subscription: { id: 'row-1' } });

    Object.defineProperty(globalThis, 'Notification', {
      value: {
        permission: 'granted',
        requestPermission: async () => 'granted',
      },
      configurable: true,
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'Notification');
  });

  it('drops a device left by another account when a new account signs in', async () => {
    const subscription = fakeSubscription();
    currentPushSubscription.mockResolvedValue(subscription);
    localStorage.setItem(OWNER_KEY, 'user-a');
    apiDelete.mockResolvedValue({ removed: false });

    await usePushStore.getState().attachAccount('user-b');

    expect(apiDelete).toHaveBeenCalledWith('/v1/push/subscribe', { endpoint: ENDPOINT });
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(OWNER_KEY)).toBeNull();
    expect(usePushStore.getState().status).toBe('off');
  });

  it('keeps the device when the same account signs in again', async () => {
    const subscription = fakeSubscription();
    currentPushSubscription.mockResolvedValue(subscription);
    localStorage.setItem(OWNER_KEY, 'user-a');

    await usePushStore.getState().attachAccount('user-a');

    expect(apiDelete).not.toHaveBeenCalled();
    expect(subscription.unsubscribe).not.toHaveBeenCalled();
    expect(localStorage.getItem(OWNER_KEY)).toBe('user-a');
  });

  it('drops a device with no recorded owner instead of handing it to the account', async () => {
    const subscription = fakeSubscription();
    currentPushSubscription.mockResolvedValue(subscription);
    apiDelete.mockResolvedValue({ removed: false });

    await usePushStore.getState().attachAccount('user-b');

    expect(apiDelete).toHaveBeenCalledWith('/v1/push/subscribe', { endpoint: ENDPOINT });
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(OWNER_KEY)).toBeNull();
  });

  it('records the signed-in account when it turns push on', async () => {
    const subscription = fakeSubscription();
    currentPushSubscription.mockResolvedValue(null);
    apiGet.mockResolvedValue({ enabled: true, publicKey: PUBLIC_KEY } satisfies PushKeyDTO);
    registerPushWorker.mockResolvedValue({});
    subscribeToPush.mockResolvedValue(subscription);

    await usePushStore.getState().attachAccount('user-a');
    await usePushStore.getState().enable();

    expect(usePushStore.getState().status).toBe('on');
    expect(localStorage.getItem(OWNER_KEY)).toBe('user-a');
  });

  it('forgets the owner when push is turned off on sign-out', async () => {
    const subscription = fakeSubscription();
    currentPushSubscription.mockResolvedValue(subscription);
    localStorage.setItem(OWNER_KEY, 'user-a');
    apiDelete.mockResolvedValue({ removed: true });

    await usePushStore.getState().detach();

    expect(localStorage.getItem(OWNER_KEY)).toBeNull();
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1);
  });
});
