import { beforeEach, describe, expect, it, vi } from 'vitest';

// The push sender and the subscription store are replaced, so these checks can
// cover retries, timeouts and dead-subscription removal without VAPID keys, a
// push service or a database. Push reads its VAPID keys when it loads, so the
// keys are set before any import runs.
const sendNotification = vi.hoisted(() => {
  process.env.VAPID_PUBLIC_KEY = 'BTestPublicKeyForPushRetry';
  process.env.VAPID_PRIVATE_KEY = 'test-private-key-for-push-retry';
  return vi.fn();
});

vi.mock('web-push', () => ({
  setVapidDetails: vi.fn(),
  sendNotification,
}));

const markUsed = vi.hoisted(() => vi.fn(async (_ids: string[]) => {}));
const markFailure = vi.hoisted(() => vi.fn(async (_ids: string[]) => {}));
const deleteByIds = vi.hoisted(() => vi.fn(async (_ids: string[]) => 0));

vi.mock('../src/repositories/push.repo', () => ({
  markUsed,
  markFailure,
  deleteByIds,
  saveSubscription: vi.fn(),
  listForUser: vi.fn(),
  findOwnerById: vi.fn(),
  findByEndpoint: vi.fn(),
  setSubscriptionZone: vi.fn(),
  deleteByEndpoint: vi.fn(),
  deliveryPlan: vi.fn(),
  pushEnabled: vi.fn(),
}));

vi.mock('../src/repositories/settings.repo', () => ({
  quietWindow: vi.fn(),
}));

import { PushQueue } from '../src/lib/push-queue';

type Subscription = Parameters<
  typeof import('../src/services/push.service').sendToSubscriptions
>[0][number];

function subscription(id: string, endpoint: string): Subscription {
  return {
    id,
    userId: 'user-1',
    deviceId: null,
    endpoint,
    p256dh: 'BOr8n2p0Xz1k-example',
    auth: 'example-auth',
    userAgent: 'test-browser',
    timeZone: null,
    failureCount: 0,
    lastUsedAt: new Date('2026-12-26T10:00:00.000Z'),
    createdAt: new Date('2026-12-26T10:00:00.000Z'),
  };
}

const payload = {
  title: 'Push Ashka',
  body: 'The gate holds',
  url: '/?conversation=c1',
  tag: 'conversation:c1',
};

function statusError(statusCode: number): Error & { statusCode: number } {
  return Object.assign(new Error(`push service answered ${statusCode}`), { statusCode });
}

describe('push delivery retries and timeouts', () => {
  beforeEach(() => {
    sendNotification.mockReset();
    markUsed.mockClear();
    markFailure.mockClear();
    deleteByIds.mockClear();
  });

  it('retries a temporary failure and removes a subscription reported gone', async () => {
    let firstCalls = 0;
    sendNotification.mockImplementation(async (target: { endpoint: string }) => {
      if (target.endpoint.endsWith('/first')) {
        firstCalls += 1;
        if (firstCalls === 1) throw statusError(503);
        return { statusCode: 201 };
      }
      if (target.endpoint.endsWith('/gone')) throw statusError(410);
      return { statusCode: 201 };
    });

    const pushService = await import('../src/services/push.service');
    const result = await pushService.sendToSubscriptions(
      [
        subscription('sub-first', 'https://push.example.test/first'),
        subscription('sub-gone', 'https://push.example.test/gone'),
        subscription('sub-third', 'https://push.example.test/third'),
      ],
      payload,
      { attempts: 2, retryDelaysMs: [1], timeoutMs: 1_000 },
    );

    expect(result).toEqual({ enabled: true, sent: 2, failed: 0, removed: 1 });

    const endpoints = sendNotification.mock.calls.map(
      ([target]) => (target as { endpoint: string }).endpoint,
    );
    expect(endpoints.filter((endpoint) => endpoint.endsWith('/first'))).toHaveLength(2);
    // A dead subscription is removed at once, not retried.
    expect(endpoints.filter((endpoint) => endpoint.endsWith('/gone'))).toHaveLength(1);
    expect(endpoints.filter((endpoint) => endpoint.endsWith('/third'))).toHaveLength(1);

    expect(markUsed.mock.calls[0]?.[0]).toHaveLength(2);
    expect(markUsed.mock.calls[0]?.[0]).toContain('sub-first');
    expect(markUsed.mock.calls[0]?.[0]).toContain('sub-third');
    expect(markFailure).toHaveBeenCalledWith([]);
    expect(deleteByIds).toHaveBeenCalledWith(['sub-gone']);
  });

  it('gives up after the last attempt and counts the failed subscription once', async () => {
    sendNotification.mockRejectedValue(statusError(500));

    const pushService = await import('../src/services/push.service');
    const result = await pushService.sendToSubscriptions(
      [subscription('sub-down', 'https://push.example.test/down')],
      payload,
      { attempts: 3, retryDelaysMs: [1, 1], timeoutMs: 1_000 },
    );

    expect(result).toEqual({ enabled: true, sent: 0, failed: 1, removed: 0 });
    expect(sendNotification).toHaveBeenCalledTimes(3);
    expect(markFailure).toHaveBeenCalledWith(['sub-down']);
    expect(deleteByIds).toHaveBeenCalledWith([]);
  });

  it('stops waiting for a push call that never settles', async () => {
    sendNotification.mockImplementation(() => new Promise(() => {}));

    const pushService = await import('../src/services/push.service');
    const started = Date.now();
    const result = await pushService.sendToSubscriptions(
      [subscription('sub-stalled', 'https://push.example.test/stalled')],
      payload,
      { attempts: 1, timeoutMs: 20 },
    );

    expect(result).toEqual({ enabled: true, sent: 0, failed: 1, removed: 0 });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(markFailure).toHaveBeenCalledWith(['sub-stalled']);
  });
});

describe('the small push queue', () => {
  it('returns at once and finishes the job in the background', async () => {
    const queue = new PushQueue({ concurrency: 1 });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const ran = vi.fn(async () => {
      await gate;
    });

    expect(queue.enqueue(ran, { label: 'slow' })).toBe(true);

    let idle = false;
    const wait = queue.onIdle().then(() => {
      idle = true;
    });
    await Promise.resolve();
    expect(idle).toBe(false);

    release();
    await wait;
    expect(idle).toBe(true);
    expect(ran).toHaveBeenCalledTimes(1);
    expect(queue.size).toBe(0);
  });

  it('retries a job that throws and then runs the next job', async () => {
    const queue = new PushQueue({ concurrency: 1, attempts: 3, retryDelaysMs: [1, 1] });
    let calls = 0;
    queue.enqueue(
      async () => {
        calls += 1;
        if (calls < 3) throw new Error('temporary failure');
      },
      { label: 'flaky' },
    );
    const next = vi.fn(async () => {});
    queue.enqueue(next, { label: 'next' });

    await queue.onIdle();

    expect(calls).toBe(3);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('abandons a job that passes its deadline and keeps working', async () => {
    const queue = new PushQueue({
      concurrency: 1,
      attempts: 1,
      jobTimeoutMs: 20,
      retryDelaysMs: [1],
    });
    queue.enqueue(() => new Promise(() => {}), { label: 'stalled' });
    const next = vi.fn(async () => {});
    queue.enqueue(next, { label: 'next' });

    await queue.onIdle();

    expect(next).toHaveBeenCalledTimes(1);
  });

  it('drops new jobs when the pending list is full', async () => {
    const queue = new PushQueue({ concurrency: 1, maxPending: 1 });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    expect(queue.enqueue(() => gate, { label: 'running' })).toBe(true);
    expect(queue.enqueue(async () => {}, { label: 'waiting' })).toBe(true);
    expect(queue.enqueue(async () => {}, { label: 'dropped' })).toBe(false);

    release();
    await queue.onIdle();
    expect(queue.size).toBe(0);
  });
});
