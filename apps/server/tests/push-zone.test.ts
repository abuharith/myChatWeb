import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { zoneToken, zoneTokenMatches } from '../src/lib/push-zone-token';

// A service worker that a push woke runs with no session, so it sends the
// device zone with a token from the payload. These checks cover that route and
// the rule that only the zone moves: the saved quiet-hours window stays.
const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const account = {
  username: `zone_a_${suffix}`,
  displayName: 'Zone Ashka',
  email: `zone_a_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};

const endpoint = `https://push.example.test/${suffix}/zone-device`;
const keys = { p256dh: 'BOr8n2p0Xz1k-zone-example', auth: 'k3y-zone-auth' };

let token = '';
let subscriptionId = '';

describe('a zone report from a closed app', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { username: account.username } });

    const registered = await request(app).post('/v1/auth/register').send(account).expect(201);
    token = registered.body.data.accessToken;

    const stored = await request(app)
      .post('/v1/push/subscribe')
      .set(auth(token))
      .send({ endpoint, keys })
      .expect(201);
    subscriptionId = stored.body.data.subscription.id;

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

  it('moves the zone and keeps the saved window', async () => {
    const reported = await request(app)
      .post('/v1/push/zone')
      .send({ subscriptionId, token: zoneToken(subscriptionId), timeZone: 'Asia/Tokyo' })
      .expect(200);
    expect(reported.body.data.updated).toBe(true);

    const settings = await request(app)
      .get('/v1/users/me/settings')
      .set(auth(token))
      .expect(200);
    expect(settings.body.data.timeZone).toBe('Asia/Tokyo');
    expect(settings.body.data.dndStartsAt).toBe('22:00');
    expect(settings.body.data.dndEndsAt).toBe('07:00');

    // The same zone again writes nothing.
    const again = await request(app)
      .post('/v1/push/zone')
      .send({ subscriptionId, token: zoneToken(subscriptionId), timeZone: 'Asia/Tokyo' })
      .expect(200);
    expect(again.body.data.updated).toBe(false);
  });

  it('refuses a token signed for another device', () => {
    expect(zoneTokenMatches(subscriptionId, zoneToken('another-subscription'))).toBe(false);
    expect(zoneTokenMatches(subscriptionId, '')).toBe(false);
    expect(zoneTokenMatches(subscriptionId, zoneToken(subscriptionId))).toBe(true);
  });

  it('refuses an unsigned report and an unknown device', async () => {
    await request(app)
      .post('/v1/push/zone')
      .send({ subscriptionId, token: 'not-a-real-token', timeZone: 'Asia/Tokyo' })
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
      .send({ subscriptionId, token: zoneToken(subscriptionId), timeZone: 'Mars/Olympus' })
      .expect(400);
  });

  it('leaves the zone alone when no quiet-hours window is set', async () => {
    await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(token))
      .send({ dndStartsAt: null, dndEndsAt: null })
      .expect(200);

    const reported = await request(app)
      .post('/v1/push/zone')
      .send({ subscriptionId, token: zoneToken(subscriptionId), timeZone: 'Europe/Berlin' })
      .expect(200);
    expect(reported.body.data.updated).toBe(false);

    const settings = await request(app)
      .get('/v1/users/me/settings')
      .set(auth(token))
      .expect(200);
    expect(settings.body.data.timeZone).toBe('Asia/Tokyo');
  });
});
