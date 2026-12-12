import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

// Web Push subscriptions over the real app and database. The test server runs
// without VAPID keys, so the delivery path reports itself as disabled instead of
// posting to a push service; the stored rows are what these checks cover.
const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const accounts = {
  owner: {
    username: `push_a_${suffix}`,
    displayName: 'Push Ashka',
    email: `push_a_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
  other: {
    username: `push_b_${suffix}`,
    displayName: 'Push Rune',
    email: `push_b_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
};

const tokens: Record<keyof typeof accounts, string> = { owner: '', other: '' };
const ids: Record<keyof typeof accounts, string> = { owner: '', other: '' };

const endpoint = `https://push.example.test/${suffix}/device-1`;
const keys = { p256dh: 'BOr8n2p0Xz1k-example-key', auth: 'k3y-example-auth' };

describe('web push subscriptions', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({
      where: {
        username: { in: Object.values(accounts).map((account) => account.username) },
      },
    });

    for (const key of Object.keys(accounts) as Array<keyof typeof accounts>) {
      const response = await request(app)
        .post('/v1/auth/register')
        .send(accounts[key])
        .expect(201);
      tokens[key] = response.body.data.accessToken;
      ids[key] = response.body.data.user.id;
    }
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: {
        username: { in: Object.values(accounts).map((account) => account.username) },
      },
    });
    await prisma.$disconnect();
  });

  it('reports the key without a session and says when delivery is off', async () => {
    const response = await request(app).get('/v1/push/key').expect(200);
    expect(response.body.data.enabled).toBe(false);
    expect(response.body.data.publicKey).toBeNull();
  });

  it('stores one row per endpoint and hands it to the newest account', async () => {
    const created = await request(app)
      .post('/v1/push/subscribe')
      .set(auth(tokens.owner))
      .send({ endpoint, keys, userAgent: 'test-browser' })
      .expect(201);
    expect(created.body.data.subscription.endpoint).toBe(endpoint);
    expect(created.body.data.subscription.userAgent).toBe('test-browser');
    expect(created.body.data.subscription.failureCount).toBe(0);

    // The browser re-subscribing (same endpoint) must not create a second row.
    await request(app)
      .post('/v1/push/subscribe')
      .set(auth(tokens.owner))
      .send({ endpoint, keys })
      .expect(201);
    const mine = await request(app)
      .get('/v1/push/subscriptions')
      .set(auth(tokens.owner))
      .expect(200);
    expect(mine.body.data.subscriptions).toHaveLength(1);

    // Another account signing in on the same browser takes the endpoint over,
    // so the first account stops receiving its notifications.
    await request(app)
      .post('/v1/push/subscribe')
      .set(auth(tokens.other))
      .send({ endpoint, keys })
      .expect(201);
    const former = await request(app)
      .get('/v1/push/subscriptions')
      .set(auth(tokens.owner))
      .expect(200);
    expect(former.body.data.subscriptions).toEqual([]);
    const theirs = await request(app)
      .get('/v1/push/subscriptions')
      .set(auth(tokens.other))
      .expect(200);
    expect(theirs.body.data.subscriptions).toHaveLength(1);
    expect(theirs.body.data.subscriptions[0].endpoint).toBe(endpoint);
  });

  it('refuses a bad subscription and a request without a session', async () => {
    await request(app)
      .post('/v1/push/subscribe')
      .set(auth(tokens.owner))
      .send({ endpoint: 'http://push.example.test/insecure', keys })
      .expect(400);
    await request(app)
      .post('/v1/push/subscribe')
      .set(auth(tokens.owner))
      .send({ endpoint, keys: { p256dh: 'only-one-key' } })
      .expect(400);
    await request(app).post('/v1/push/subscribe').send({ endpoint, keys }).expect(401);
  });

  it('removes only the caller’s own subscription', async () => {
    const removed = await request(app)
      .delete('/v1/push/subscribe')
      .set(auth(tokens.owner))
      .send({ endpoint })
      .expect(200);
    // The endpoint belongs to the other account now, so nothing is removed here.
    expect(removed.body.data.removed).toBe(false);

    await request(app)
      .delete('/v1/push/subscribe')
      .set(auth(tokens.other))
      .send({ endpoint })
      .expect(200);

    const empty = await request(app)
      .get('/v1/push/subscriptions')
      .set(auth(tokens.other))
      .expect(200);
    expect(empty.body.data.subscriptions).toEqual([]);

    // Removing an endpoint that is already gone is not an error.
    const again = await request(app)
      .delete('/v1/push/subscribe')
      .set(auth(tokens.other))
      .send({ endpoint })
      .expect(200);
    expect(again.body.data.removed).toBe(false);
  });

  it('answers a test with enabled: false when the server has no VAPID keys', async () => {
    const response = await request(app)
      .post('/v1/push/test')
      .set(auth(tokens.owner))
      .expect(200);
    expect(response.body.data).toEqual({ enabled: false, sent: 0, failed: 0, removed: 0 });
  });
});
