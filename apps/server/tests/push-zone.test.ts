import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { zoneToken, zoneTokenMatches } from '../src/lib/push-zone-token';
import { deliveryPlan } from '../src/repositories/push.repo';

// A service worker that a push woke runs with no session, so it sends the
// device zone with a token from the payload. These checks cover that route, the
// open-app route, and the rule that a zone belongs to one device: a laptop in
// Berlin cannot move a phone's quiet-hours window. The two times stay as set on
// the account, and the account zone is the fallback for a device with none.
const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const account = {
  username: `zone_a_${suffix}`,
  displayName: 'Zone Ashka',
  email: `zone_a_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};

const laptopEndpoint = `https://push.example.test/${suffix}/laptop`;
const phoneEndpoint = `https://push.example.test/${suffix}/phone`;
const keys = { p256dh: 'BOr8n2p0Xz1k-zone-example', auth: 'k3y-zone-auth' };

let token = '';
let userId = '';
let laptopId = '';
let phoneId = '';

async function zoneOf(id: string): Promise<string | null> {
  const row = await prisma.pushSubscription.findUnique({
    where: { id },
    select: { timeZone: true },
  });
  return row?.timeZone ?? null;
}

describe('a quiet-hours zone belongs to one device', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { username: account.username } });

    const registered = await request(app).post('/v1/auth/register').send(account).expect(201);
    token = registered.body.data.accessToken;
    userId = registered.body.data.user.id;

    const laptop = await request(app)
      .post('/v1/push/subscribe')
      .set(auth(token))
      .send({ endpoint: laptopEndpoint, keys })
      .expect(201);
    laptopId = laptop.body.data.subscription.id;

    const phone = await request(app)
      .post('/v1/push/subscribe')
      .set(auth(token))
      .send({ endpoint: phoneEndpoint, keys })
      .expect(201);
    phoneId = phone.body.data.subscription.id;

    await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(token))
      .send({ dndStartsAt: '22:00', dndEndsAt: '07:00', timeZone: 'Europe/Berlin' })
      .expect(200);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { username: account.username } });
    await prisma.$disconnect();
  });

  it('moves the reporting device alone and keeps the account zone', async () => {
    const reported = await request(app)
      .post('/v1/push/zone')
      .send({ subscriptionId: laptopId, token: zoneToken(laptopId), timeZone: 'Asia/Tokyo' })
      .expect(200);
    expect(reported.body.data.updated).toBe(true);

    expect(await zoneOf(laptopId)).toBe('Asia/Tokyo');
    // The phone never reported, so it still reads the account fallback.
    expect(await zoneOf(phoneId)).toBeNull();

    const settings = await request(app)
      .get('/v1/users/me/settings')
      .set(auth(token))
      .expect(200);
    expect(settings.body.data.timeZone).toBe('Europe/Berlin');
    expect(settings.body.data.dndStartsAt).toBe('22:00');
    expect(settings.body.data.dndEndsAt).toBe('07:00');

    // The same zone again writes nothing.
    const again = await request(app)
      .post('/v1/push/zone')
      .send({ subscriptionId: laptopId, token: zoneToken(laptopId), timeZone: 'Asia/Tokyo' })
      .expect(200);
    expect(again.body.data.updated).toBe(false);
  });

  it('moves one device from an open app, by its endpoint', async () => {
    await request(app)
      .patch('/v1/push/zone')
      .set(auth(token))
      .send({ endpoint: phoneEndpoint, timeZone: 'America/New_York' })
      .expect(200)
      .expect({ data: { updated: true } });

    expect(await zoneOf(phoneId)).toBe('America/New_York');
    expect(await zoneOf(laptopId)).toBe('Asia/Tokyo');

    // The laptop is not this account's endpoint, so nothing moves.
    await request(app)
      .patch('/v1/push/zone')
      .set(auth(token))
      .send({ endpoint: `https://push.example.test/${suffix}/missing`, timeZone: 'UTC' })
      .expect(404);
  });

  it('refuses a token signed for another device', () => {
    expect(zoneTokenMatches(laptopId, zoneToken('another-subscription'))).toBe(false);
    expect(zoneTokenMatches(laptopId, '')).toBe(false);
    expect(zoneTokenMatches(laptopId, zoneToken(laptopId))).toBe(true);
  });

  it('refuses an unsigned report and an unknown device', async () => {
    await request(app)
      .post('/v1/push/zone')
      .send({ subscriptionId: laptopId, token: 'not-a-real-token', timeZone: 'Asia/Tokyo' })
      .expect(403);

    await request(app)
      .post('/v1/push/zone')
      .send({
        subscriptionId: 'missing-subscription',
        token: zoneToken('missing-subscription'),
        timeZone: 'Asia/Tokyo',
      })
      .expect(404);

    // A zone name the runtime does not know is refused before it reaches a row.
    await request(app)
      .post('/v1/push/zone')
      .send({ subscriptionId: laptopId, token: zoneToken(laptopId), timeZone: 'Mars/Olympus' })
      .expect(400);
  });

  it('decides each device on its own zone, and the fallback when it has none', async () => {
    // 02:00 UTC is 03:00 in Berlin (inside 22:00–07:00) and 21:00 the day
    // before in New York (outside it).
    const now = new Date('2026-01-15T02:00:00.000Z');
    await prisma.pushSubscription.update({
      where: { id: phoneId },
      data: { timeZone: 'America/New_York' },
    });
    await prisma.pushSubscription.update({
      where: { id: laptopId },
      data: { timeZone: null },
    });

    const plan = await deliveryPlan(userId, now);

    expect(plan.muted).toBe(false);
    expect(plan.allowed.map((row) => row.id)).toEqual([phoneId]);
    expect(plan.quiet).toBe(1);

    // The laptop's own zone wins over the account zone once it reports one.
    await prisma.pushSubscription.update({
      where: { id: laptopId },
      data: { timeZone: 'America/New_York' },
    });
    const both = await deliveryPlan(userId, now);
    expect(both.allowed.map((row) => row.id).sort()).toEqual([laptopId, phoneId].sort());
    expect(both.quiet).toBe(0);
  });

  it('leaves a device zone alone when no quiet-hours window is set', async () => {
    await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(token))
      .send({ dndStartsAt: null, dndEndsAt: null })
      .expect(200);

    const before = await zoneOf(laptopId);
    const reported = await request(app)
      .post('/v1/push/zone')
      .send({ subscriptionId: laptopId, token: zoneToken(laptopId), timeZone: 'Europe/Berlin' })
      .expect(200);
    expect(reported.body.data.updated).toBe(false);
    expect(await zoneOf(laptopId)).toBe(before);
  });
});
