import { beforeEach, describe, expect, it, vi } from 'vitest';

// The push sender is replaced, so this file can check the body each device
// would receive without VAPID keys and without a push service. The module under
// test reads its VAPID keys from the environment when it loads, so the keys are
// set before the first import of it.
const sendNotification = vi.hoisted(() => vi.fn());

vi.mock('web-push', () => ({
  setVapidDetails: vi.fn(),
  sendNotification,
}));

type Subscription = Parameters<
  typeof import('../src/services/push.service').sendToSubscriptions
>[0][number];

const rows: Subscription[] = [
  {
    id: 'sub-laptop',
    userId: 'user-1',
    deviceId: null,
    endpoint: 'https://push.example.test/laptop',
    p256dh: 'BOr8n2p0Xz1k-laptop',
    auth: 'laptop-auth',
    userAgent: 'test-browser',
    timeZone: null,
    failureCount: 0,
    lastUsedAt: new Date('2026-12-13T10:00:00.000Z'),
    createdAt: new Date('2026-12-13T10:00:00.000Z'),
  },
  {
    id: 'sub-phone',
    userId: 'user-1',
    deviceId: null,
    endpoint: 'https://push.example.test/phone',
    p256dh: 'BOr8n2p0Xz1k-phone',
    auth: 'phone-auth',
    userAgent: 'test-browser',
    timeZone: null,
    failureCount: 0,
    lastUsedAt: new Date('2026-12-13T10:00:00.000Z'),
    createdAt: new Date('2026-12-13T10:00:00.000Z'),
  },
];

describe('the push body sent to each subscription', () => {
  beforeEach(() => {
    sendNotification.mockReset();
    sendNotification.mockResolvedValue({ statusCode: 201 });
  });

  it('carries that subscription id and its own signed token', async () => {
    process.env.VAPID_PUBLIC_KEY = 'BTestPublicKeyForZoneReport';
    process.env.VAPID_PRIVATE_KEY = 'test-private-key-for-zone-report';
    const { zoneToken } = await import('../src/lib/push-zone-token');
    const pushService = await import('../src/services/push.service');

    const result = await pushService.sendToSubscriptions(rows, {
      title: 'Rune Kael',
      body: 'Two minutes out',
      tag: 'conversation:c1',
    });

    expect(result).toEqual({ enabled: true, sent: 2, failed: 0, removed: 0 });
    expect(sendNotification).toHaveBeenCalledTimes(2);

    const bodyFor = (endpoint: string) => {
      const call = sendNotification.mock.calls.find(
        ([target]) => (target as { endpoint: string }).endpoint === endpoint,
      );
      expect(call).toBeDefined();
      return JSON.parse(call?.[1] as string);
    };

    const laptop = bodyFor('https://push.example.test/laptop');
    const phone = bodyFor('https://push.example.test/phone');

    // The notification itself is unchanged; the report is the only addition.
    expect(laptop).toMatchObject({
      title: 'Rune Kael',
      body: 'Two minutes out',
      tag: 'conversation:c1',
    });
    expect(laptop.report).toEqual({
      subscriptionId: 'sub-laptop',
      token: zoneToken('sub-laptop'),
    });
    expect(phone.report).toEqual({
      subscriptionId: 'sub-phone',
      token: zoneToken('sub-phone'),
    });

    // A token names one device only, so the two bodies must not share one.
    expect(laptop.report.token).not.toBe(phone.report.token);
  });
});
