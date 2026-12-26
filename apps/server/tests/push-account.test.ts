import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

// Push belongs to one account per device. When another account signs in on the
// same browser, the sign-in names the browser endpoint and the server removes
// the old account's row; the new account starts with no device until it turns
// push on again. Both directions and all three sign-in routes are checked.
const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const keys = { p256dh: 'BOr8n2p0Xz1k-push-account', auth: 'k3y-push-account' };
const endpoint = (name: string) => `https://push.example.test/${suffix}/${name}`;

const accounts = {
  alice: {
    username: `pacct_a_${suffix}`,
    displayName: 'Push Alice',
    email: `pacct_a_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
  bob: {
    username: `pacct_b_${suffix}`,
    displayName: 'Push Bob',
    email: `pacct_b_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
  cara: {
    username: `pacct_c_${suffix}`,
    displayName: 'Push Cara',
    email: `pacct_c_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
};

const tokens: Record<keyof typeof accounts, string> = { alice: '', bob: '', cara: '' };
const ids: Record<keyof typeof accounts, string> = { alice: '', bob: '', cara: '' };
let bobRecoveryCode = '';

async function subscribe(token: string, endpointUrl: string) {
  return request(app)
    .post('/v1/push/subscribe')
    .set(auth(token))
    .send({ endpoint: endpointUrl, keys })
    .expect(201);
}

async function listEndpoints(token: string): Promise<string[]> {
  const response = await request(app)
    .get('/v1/push/subscriptions')
    .set(auth(token))
    .expect(200);
  return response.body.data.subscriptions.map((row: { endpoint: string }) => row.endpoint);
}

function rowsFor(endpointUrl: string) {
  return prisma.pushSubscription.findMany({
    where: { endpoint: endpointUrl },
    select: { id: true, userId: true },
  });
}

describe('a push subscription belongs to one account per device', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({
      where: { username: { in: Object.values(accounts).map((account) => account.username) } },
    });

    for (const key of ['alice', 'bob'] as const) {
      const response = await request(app)
        .post('/v1/auth/register')
        .send(accounts[key])
        .expect(201);
      tokens[key] = response.body.data.accessToken;
      ids[key] = response.body.data.user.id;
      if (key === 'bob') bobRecoveryCode = response.body.data.recoveryCode;
    }
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { username: { in: Object.values(accounts).map((account) => account.username) } },
    });
    await prisma.$disconnect();
  });

  it('releases the old account row when another account signs in, both ways', async () => {
    const device = endpoint('switch');
    await subscribe(tokens.alice, device);
    expect(await listEndpoints(tokens.alice)).toEqual([device]);

    // Alice -> Bob on the same browser.
    const bobLogin = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: accounts.bob.username, password: accounts.bob.password, pushEndpoint: device })
      .expect(200);
    tokens.bob = bobLogin.body.data.accessToken;

    expect(await listEndpoints(tokens.alice)).toEqual([]);
    expect(await listEndpoints(tokens.bob)).toEqual([]);
    expect(await rowsFor(device)).toEqual([]);

    // Bob turns push on for the same browser: one row, owned by Bob.
    await subscribe(tokens.bob, device);
    expect(await rowsFor(device)).toMatchObject([{ userId: ids.bob }]);

    // Bob -> Alice on the same browser.
    const aliceLogin = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: accounts.alice.username, password: accounts.alice.password, pushEndpoint: device })
      .expect(200);
    tokens.alice = aliceLogin.body.data.accessToken;

    expect(await listEndpoints(tokens.bob)).toEqual([]);
    expect(await rowsFor(device)).toEqual([]);

    await subscribe(tokens.alice, device);
    const rows = await rowsFor(device);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBe(ids.alice);
  });

  it('keeps the device when the same account signs in again', async () => {
    const device = endpoint('same');
    await subscribe(tokens.alice, device);
    const before = await rowsFor(device);
    expect(before).toHaveLength(1);

    const login = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: accounts.alice.username, password: accounts.alice.password, pushEndpoint: device })
      .expect(200);
    tokens.alice = login.body.data.accessToken;

    expect(await listEndpoints(tokens.alice)).toContain(device);
    expect(await rowsFor(device)).toEqual(before);
  });

  it('refuses a push endpoint that is not https on sign-in', async () => {
    await request(app)
      .post('/v1/auth/login')
      .send({
        identifier: accounts.alice.username,
        password: accounts.alice.password,
        pushEndpoint: 'http://push.example.test/insecure',
      })
      .expect(400);
  });

  it('drops the old row when a new account registers on the same browser', async () => {
    const device = endpoint('register');
    await subscribe(tokens.alice, device);

    const registered = await request(app)
      .post('/v1/auth/register')
      .send({ ...accounts.cara, pushEndpoint: device })
      .expect(201);
    tokens.cara = registered.body.data.accessToken;
    ids.cara = registered.body.data.user.id;

    expect(await rowsFor(device)).toEqual([]);
    expect(await listEndpoints(tokens.cara)).toEqual([]);

    await subscribe(tokens.cara, device);
    expect(await rowsFor(device)).toMatchObject([{ userId: ids.cara }]);
    expect(await listEndpoints(tokens.alice)).not.toContain(device);
  });

  it('drops the old row on a password reset from the same browser', async () => {
    const device = endpoint('reset');
    await subscribe(tokens.alice, device);

    const reset = await request(app)
      .post('/v1/auth/reset-password')
      .send({
        identifier: accounts.bob.username,
        recoveryCode: bobRecoveryCode,
        newPassword: 'another-long-password',
        pushEndpoint: device,
      })
      .expect(200);
    tokens.bob = reset.body.data.accessToken;

    expect(await rowsFor(device)).toEqual([]);
    expect(await listEndpoints(tokens.bob)).toEqual([]);
    expect(await listEndpoints(tokens.alice)).not.toContain(device);
  });
});
