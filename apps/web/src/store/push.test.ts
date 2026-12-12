import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PushKeyDTO } from '@voidlink/shared';

const apiGet = vi.hoisted(() => vi.fn());
const apiPost = vi.hoisted(() => vi.fn());
const apiDelete = vi.hoisted(() => vi.fn());

vi.mock('../lib/api', () => ({
  api: { get: apiGet, post: apiPost, patch: vi.fn(), delete: apiDelete },
  ApiError: class ApiError extends Error {},
}));

import { usePushStore } from './push';

const PUBLIC_KEY = 'BOrVXzExampleKey';

function fakeSubscription(endpoint = 'https://push.example.test/abc') {
  return {
    endpoint,
    toJSON: () => ({
      endpoint,
      keys: { p256dh: 'browser-p256dh', auth: 'browser-auth' },
    }),
    unsubscribe: vi.fn().mockResolvedValue(true),
  };
}

function installBrowser(options: {
  permission?: NotificationPermission;
  subscription?: ReturnType<typeof fakeSubscription> | null;
  withWorker?: boolean;
}) {
  const subscription = options.subscription ?? null;
  const registration = {
    pushManager: {
      getSubscription: async () => subscription,
      subscribe: async () => subscription,
    },
  };

  const navigatorValue: Record<string, unknown> = { userAgent: 'vitest-browser' };
  if (options.withWorker !== false) {
    navigatorValue.serviceWorker = {
      register: async () => registration,
      getRegistration: async () => registration,
    };
  }
  Object.defineProperty(globalThis, 'navigator', {
    value: navigatorValue,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'Notification', {
    value: {
      permission: options.permission ?? 'default',
      requestPermission: async () => options.permission ?? 'default',
    },
    configurable: true,
  });
  return { subscription, registration };
}

describe('push store', () => {
  beforeEach(() => {
    usePushStore.getState().reset();
    apiGet.mockReset();
    apiPost.mockReset();
    apiDelete.mockReset();
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'Notification');
  });

  it('says so when the browser has no service worker', async () => {
    installBrowser({ withWorker: false });

    await usePushStore.getState().refresh();

    expect(usePushStore.getState().status).toBe('unsupported');
    expect(apiGet).not.toHaveBeenCalled();
  });

  it('leaves push off when the server has no keys', async () => {
    installBrowser({});
    apiGet.mockResolvedValue({ enabled: false, publicKey: null } satisfies PushKeyDTO);

    await usePushStore.getState().refresh();

    expect(usePushStore.getState().status).toBe('unconfigured');
  });

  it('reports a denied permission and does not subscribe', async () => {
    installBrowser({ permission: 'denied' });
    apiGet.mockResolvedValue({ enabled: true, publicKey: PUBLIC_KEY } satisfies PushKeyDTO);

    await usePushStore.getState().refresh();
    expect(usePushStore.getState().status).toBe('denied');

    await usePushStore.getState().enable();
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('shows an existing device subscription as on', async () => {
    installBrowser({ permission: 'granted', subscription: fakeSubscription() });
    apiGet.mockResolvedValue({ enabled: true, publicKey: PUBLIC_KEY } satisfies PushKeyDTO);

    await usePushStore.getState().refresh();

    expect(usePushStore.getState().status).toBe('on');
  });

  it('stores the subscription after the user allows notifications', async () => {
    const subscription = fakeSubscription();
    installBrowser({ permission: 'granted', subscription });
    apiGet.mockResolvedValue({ enabled: true, publicKey: PUBLIC_KEY } satisfies PushKeyDTO);
    apiPost.mockResolvedValue({ subscription: { id: 'row-1' } });

    await usePushStore.getState().enable();

    expect(apiPost).toHaveBeenCalledWith('/v1/push/subscribe', {
      endpoint: subscription.endpoint,
      keys: { p256dh: 'browser-p256dh', auth: 'browser-auth' },
      userAgent: 'vitest-browser',
    });
    expect(usePushStore.getState().status).toBe('on');
  });

  it('removes the endpoint on the server before dropping it locally', async () => {
    const subscription = fakeSubscription();
    installBrowser({ permission: 'granted', subscription });
    apiDelete.mockResolvedValue({ removed: true });

    await usePushStore.getState().disable();

    expect(apiDelete).toHaveBeenCalledWith('/v1/push/subscribe', {
      endpoint: subscription.endpoint,
    });
    expect(subscription.unsubscribe).toHaveBeenCalled();
    expect(usePushStore.getState().status).toBe('off');
  });

  it('reports how many devices the test reached', async () => {
    installBrowser({ permission: 'granted', subscription: fakeSubscription() });
    apiPost.mockResolvedValue({ enabled: true, sent: 1, failed: 0, removed: 0 });

    await usePushStore.getState().sendTest();

    expect(usePushStore.getState().message).toBe('Sent to 1 device.');
  });

  it('drops the server row and the device subscription on sign-out', async () => {
    const subscription = fakeSubscription();
    installBrowser({ permission: 'granted', subscription });
    usePushStore.setState({ status: 'on' });
    apiDelete.mockResolvedValue({ removed: true });

    await usePushStore.getState().detach();

    expect(apiDelete).toHaveBeenCalledWith('/v1/push/subscribe', {
      endpoint: subscription.endpoint,
    });
    expect(subscription.unsubscribe).toHaveBeenCalled();
    expect(usePushStore.getState().status).toBe('unknown');
  });

  it('still signs out when the server row cannot be removed', async () => {
    const subscription = fakeSubscription();
    installBrowser({ permission: 'granted', subscription });
    apiDelete.mockRejectedValue(new Error('offline'));

    await expect(usePushStore.getState().detach()).resolves.toBeUndefined();

    // The device is dropped anyway, so a dead session leaves no live endpoint.
    expect(subscription.unsubscribe).toHaveBeenCalled();
    expect(usePushStore.getState().status).toBe('unknown');
  });
});
