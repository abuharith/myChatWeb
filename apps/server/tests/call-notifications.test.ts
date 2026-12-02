import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const { default: request } = await import('supertest');
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');
const {
  create: createCall,
  decline,
  end,
  sweepRingingCalls,
} = await import('../src/services/call.service');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const userA = {
  username: `notif_a_${suffix}`,
  displayName: 'Notif Ashka',
  email: `notif_a_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userB = {
  username: `notif_b_${suffix}`,
  displayName: 'Notif Rune',
  email: `notif_b_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};

let tokenA = '';
let tokenB = '';
let userAId = '';
let userBId = '';
let conversationId = '';

describe('call notifications', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({
      where: { username: { in: [userA.username, userB.username] } },
    });

    const a = await request(app).post('/v1/auth/register').send(userA).expect(201);
    const b = await request(app).post('/v1/auth/register').send(userB).expect(201);
    tokenA = a.body.data.accessToken;
    tokenB = b.body.data.accessToken;
    userAId = a.body.data.user.id;
    userBId = b.body.data.user.id;

    const direct = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenA))
      .send({ type: 'DIRECT', participantId: userBId })
      .expect(201);
    conversationId = direct.body.data.conversation.id;
  }, 60_000);

  afterAll(async () => {
    await prisma.call.deleteMany({ where: { conversationId } });
    await prisma.conversation.deleteMany({ where: { id: conversationId } });
    await prisma.user.deleteMany({
      where: { username: { in: [userA.username, userB.username] } },
    });
    await prisma.$disconnect();
  });

  it('notifies the caller when the callee declines, once', async () => {
    const call = await createCall(userAId, { conversationId, kind: 'AUDIO' });
    const declined = await decline(userBId, call.id);
    expect(declined.status).toBe('DECLINED');

    const feed = await request(app).get('/v1/notifications').set(auth(tokenA)).expect(200);
    expect(feed.body.data.unreadCount).toBe(1);
    expect(feed.body.data.notifications).toHaveLength(1);
    expect(feed.body.data.notifications[0]).toMatchObject({
      callId: call.id,
      conversationId,
      kind: 'AUDIO',
      outcome: 'DECLINED',
      from: { id: userBId, displayName: userB.displayName },
      readAt: null,
    });

    // The decliner does not get a missed-call badge for their own refusal.
    const callee = await request(app)
      .get('/v1/notifications')
      .set(auth(tokenB))
      .expect(200);
    expect(callee.body.data).toMatchObject({ notifications: [], unreadCount: 0 });

    // Closing an already terminal call must not add a second notification.
    await decline(userBId, call.id);
    const again = await request(app).get('/v1/notifications').set(auth(tokenA)).expect(200);
    expect(again.body.data.unreadCount).toBe(1);

    const read = await request(app)
      .post('/v1/notifications/read')
      .set(auth(tokenA))
      .expect(200);
    expect(read.body.data.unreadCount).toBe(0);
    expect(
      read.body.data.notifications.some((row: { readAt: string | null }) => !row.readAt),
    ).toBe(false);

    const cleared = await request(app)
      .get('/v1/notifications')
      .set(auth(tokenA))
      .expect(200);
    expect(cleared.body.data).toMatchObject({ notifications: [], unreadCount: 0 });
  });

  it('records a ring-out for the callee and does not resurrect a read miss', async () => {
    const call = await createCall(userAId, { conversationId, kind: 'VIDEO' });
    await prisma.call.update({
      where: { id: call.id },
      data: { ringExpiresAt: new Date(Date.now() - 1_000) },
    });

    // Earlier tests may leave a live ringing call in this conversation; isolate
    // this one by sweeping until it is closed.
    const swept = await sweepRingingCalls();
    expect(swept.map((row) => row.id)).toContain(call.id);

    const feed = await request(app).get('/v1/notifications').set(auth(tokenB)).expect(200);
    const missed = feed.body.data.notifications.filter(
      (row: { callId: string }) => row.callId === call.id,
    );
    expect(missed).toHaveLength(1);
    expect(missed[0]).toMatchObject({
      outcome: 'MISSED',
      kind: 'VIDEO',
      from: { id: userAId, displayName: userA.displayName },
    });

    await request(app).post('/v1/notifications/read').set(auth(tokenB)).expect(200);

    // A second sweep of a call that was already swept must stay silent.
    await sweepRingingCalls();
    const after = await request(app).get('/v1/notifications').set(auth(tokenB)).expect(200);
    expect(after.body.data.unreadCount).toBe(0);
  });

  it('records a caller withdrawing before an answer as a miss for the callee', async () => {
    const call = await createCall(userBId, { conversationId, kind: 'AUDIO' });
    const canceled = await end(userBId, call.id);
    expect(canceled).toMatchObject({ status: 'MISSED', endReason: 'CANCELED' });

    const feed = await request(app).get('/v1/notifications').set(auth(tokenA)).expect(200);
    const rows = feed.body.data.notifications.filter(
      (row: { callId: string }) => row.callId === call.id,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ outcome: 'MISSED', from: { id: userBId } });

    const caller = await request(app)
      .get('/v1/notifications')
      .set(auth(tokenB))
      .expect(200);
    expect(
      caller.body.data.notifications.some(
        (row: { callId: string }) => row.callId === call.id,
      ),
    ).toBe(false);
  });

  it('counts only missed-call notifications in the Calls badge', async () => {
    await prisma.notification.updateMany({
      where: { userId: { in: [userAId, userBId] } },
      data: { readAt: new Date() },
    });

    // The same table also carries chat, story and system rows; none of them is
    // a missed call, so none of them may raise the Calls badge.
    await prisma.notification.createMany({
      data: [
        { id: `test.${suffix}.story`, userId: userAId, type: 'STORY', payload: {} },
        { id: `test.${suffix}.mention`, userId: userAId, type: 'MENTION', payload: {} },
        {
          id: `test.${suffix}.incoming`,
          userId: userAId,
          type: 'CALL_INCOMING',
          payload: {},
        },
      ],
    });

    const feed = await request(app).get('/v1/notifications').set(auth(tokenA)).expect(200);
    expect(feed.body.data).toMatchObject({ notifications: [], unreadCount: 0 });

    await request(app).post('/v1/notifications/read').set(auth(tokenA)).expect(200);
  });

  it('requires auth for the feed and the mark-read route', async () => {
    await request(app).get('/v1/notifications').expect(401);
    await request(app).post('/v1/notifications/read').expect(401);
  });
});
