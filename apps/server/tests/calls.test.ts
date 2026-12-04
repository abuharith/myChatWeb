import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';

// Call credentials must be observable in this suite; set them before the app
// modules read the environment.
process.env.TURN_URL = 'turn:127.0.0.1:3478';
process.env.TURN_SECRET = 'test-turn-secret';
process.env.TURN_CREDENTIAL_TTL = '600';
process.env.STUN_URLS = 'stun:127.0.0.1:3478';

const { default: request } = await import('supertest');
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');
const {
  accept,
  activeForConversation,
  create: createCall,
  decline,
  joinableGroupCalls,
  leave,
  reapInterruptedCalls,
  sweepRingingCalls,
} = await import('../src/services/call.service');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const userA = {
  username: `call_a_${suffix}`,
  displayName: 'Call Ashka',
  email: `call_a_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userB = {
  username: `call_b_${suffix}`,
  displayName: 'Call Rune',
  email: `call_b_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userC = {
  username: `call_c_${suffix}`,
  displayName: 'Call Vex',
  email: `call_c_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};

let tokenA = '';
let tokenB = '';
let tokenC = '';
let userAId = '';
let userBId = '';
let userCId = '';
let convAB = '';
let convABC = '';
const createdConversations: string[] = [];

describe('calls service and routes', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({
      where: { username: { in: [userA.username, userB.username, userC.username] } },
    });

    const a = await request(app).post('/v1/auth/register').send(userA).expect(201);
    const b = await request(app).post('/v1/auth/register').send(userB).expect(201);
    const c = await request(app).post('/v1/auth/register').send(userC).expect(201);
    tokenA = a.body.data.accessToken;
    tokenB = b.body.data.accessToken;
    tokenC = c.body.data.accessToken;
    userAId = a.body.data.user.id;
    userBId = b.body.data.user.id;
    userCId = c.body.data.user.id;

    const direct = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenA))
      .send({ type: 'DIRECT', participantId: userBId })
      .expect(201);
    convAB = direct.body.data.conversation.id;

    const group = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenA))
      .send({ type: 'GROUP', title: 'Call Ring', memberIds: [userBId, userCId] })
      .expect(201);
    convABC = group.body.data.conversation.id;

    createdConversations.push(convAB, convABC);
  }, 60_000);

  afterAll(async () => {
    await prisma.call.deleteMany({
      where: { conversationId: { in: createdConversations } },
    });
    await prisma.conversation.deleteMany({ where: { id: { in: createdConversations } } });
    await prisma.user.deleteMany({
      where: { username: { in: [userA.username, userB.username, userC.username] } },
    });
    await prisma.$disconnect();
  });

  it('requires auth and never lists another account’s calls', async () => {
    await request(app).get('/v1/calls').expect(401);

    const list = await request(app).get('/v1/calls').set(auth(tokenC)).expect(200);
    expect(list.body.data).toMatchObject({ calls: [], hasMore: false, nextCursor: null });
  });

  it('creates a 1-to-1 call, posts a CALL message, and hides it from outsiders', async () => {
    const created = await request(app)
      .post('/v1/calls')
      .set(auth(tokenA))
      .send({ conversationId: convAB, kind: 'AUDIO' })
      .expect(201);

    const call = created.body.data.call;
    expect(call).toMatchObject({
      conversationId: convAB,
      kind: 'AUDIO',
      scope: 'DIRECT',
      status: 'RINGING',
      transport: 'P2P',
      initiatorId: userAId,
      answeredAt: null,
      endedAt: null,
      durationSeconds: null,
    });
    expect(call.ringExpiresAt).toBeTypeOf('string');
    expect(call.participants).toHaveLength(2);
    expect(
      call.participants.find((p: { userId: string }) => p.userId === userAId)?.state,
    ).toBe('JOINED');
    expect(
      call.participants.find((p: { userId: string }) => p.userId === userBId)?.state,
    ).toBe('RINGING');

    // The call is part of the chat timeline, not only the history table.
    const messages = await request(app)
      .get(`/v1/conversations/${convAB}/messages`)
      .set(auth(tokenB))
      .expect(200);
    expect(messages.body.data.messages.at(-1)).toMatchObject({
      type: 'CALL',
      body: null,
    });

    // A stranger cannot read the call by id, and does not see it in history.
    await request(app).get(`/v1/calls/${call.id}`).set(auth(tokenC)).expect(404);
    const list = await request(app).get('/v1/calls').set(auth(tokenC)).expect(200);
    expect(list.body.data.calls).toEqual([]);
  });

  it('allows one live call per conversation and records a hang-up', async () => {
    const live = await request(app).get('/v1/calls').set(auth(tokenA)).expect(200);
    const callId = live.body.data.calls[0].id as string;

    const conflict = await request(app)
      .post('/v1/calls')
      .set(auth(tokenA))
      .send({ conversationId: convAB, kind: 'VIDEO' })
      .expect(409);
    expect(conflict.body.error.code).toBe('CONFLICT');

    const ended = await request(app)
      .post(`/v1/calls/${callId}/end`)
      .set(auth(tokenB))
      .expect(200);
    expect(ended.body.data.call).toMatchObject({
      status: 'ENDED',
      endReason: 'HANGUP',
      durationSeconds: null,
    });
    expect(ended.body.data.call.endedAt).toBeTypeOf('string');

    // Ending again is idempotent rather than a second transition.
    const again = await request(app)
      .post(`/v1/calls/${callId}/end`)
      .set(auth(tokenA))
      .expect(200);
    expect(again.body.data.call.status).toBe('ENDED');
  });

  it('refuses a callee whose settings say nobody can call them', async () => {
    await prisma.userSettings.update({
      where: { userId: userBId },
      data: { whoCanCall: 'NOBODY' },
    });
    try {
      const denied = await request(app)
        .post('/v1/calls')
        .set(auth(tokenA))
        .send({ conversationId: convAB, kind: 'AUDIO' })
        .expect(403);
      expect(denied.body.error.code).toBe('FORBIDDEN');
    } finally {
      await prisma.userSettings.update({
        where: { userId: userBId },
        data: { whoCanCall: 'EVERYONE' },
      });
    }
  });

  it('accepts, then writes the answered duration when a participant leaves', async () => {
    const created = await request(app)
      .post('/v1/calls')
      .set(auth(tokenA))
      .send({ conversationId: convAB, kind: 'VIDEO' })
      .expect(201);
    const callId = created.body.data.call.id as string;

    const tokenDenied = await request(app)
      .post(`/v1/calls/${callId}/token`)
      .set(auth(tokenB))
      .expect(400); // direct calls have no LiveKit token; the call still rings
    expect(tokenDenied.body.error.message).toContain('group calls');

    const accept = await import('../src/services/call.service').then((m) =>
      m.accept(userBId, callId),
    );
    expect(accept.status).toBe('ACTIVE');
    expect(accept.answeredAt).toBeTypeOf('string');

    // Backdate the answer so the duration is deterministic.
    await prisma.call.update({
      where: { id: callId },
      data: { answeredAt: new Date(Date.now() - 65_000) },
    });

    const left = await request(app)
      .post(`/v1/calls/${callId}/participants/leave`)
      .set(auth(tokenB))
      .expect(200);
    expect(left.body.data.call.status).toBe('ENDED');
    expect(left.body.data.call.durationSeconds).toBeGreaterThanOrEqual(60);
    expect(left.body.data.call.durationSeconds).toBeLessThanOrEqual(70);
  });

  it('ends a direct call when the callee declines', async () => {
    const created = await request(app)
      .post('/v1/calls')
      .set(auth(tokenA))
      .send({ conversationId: convAB, kind: 'AUDIO' })
      .expect(201);
    const callId = created.body.data.call.id as string;

    const declined = await decline(userBId, callId);
    expect(declined.status).toBe('DECLINED');
    expect(declined.endReason).toBe('DECLINED');

    const viewer = await request(app)
      .get(`/v1/calls/${callId}`)
      .set(auth(tokenA))
      .expect(200);
    expect(viewer.body.data.call.status).toBe('DECLINED');
  });

  it('records a caller cancelling before an answer as a missed call', async () => {
    const call = await createCall(userAId, { conversationId: convAB, kind: 'AUDIO' });

    const ended = await request(app)
      .post(`/v1/calls/${call.id}/end`)
      .set(auth(tokenA))
      .expect(200);
    expect(ended.body.data.call).toMatchObject({ status: 'MISSED', endReason: 'CANCELED' });
  });

  it('returns the CALL timeline message with its call context', async () => {
    const call = await createCall(userAId, { conversationId: convAB, kind: 'VIDEO' });

    const page = await request(app)
      .get(`/v1/conversations/${convAB}/messages`)
      .set(auth(tokenA))
      .expect(200);
    const message = page.body.data.messages.find(
      (row: { type: string; call: { id: string } | null }) =>
        row.type === 'CALL' && row.call?.id === call.id,
    );
    expect(message).toBeDefined();
    expect(message.call).toMatchObject({
      kind: 'VIDEO',
      status: 'RINGING',
      endReason: null,
      durationSeconds: null,
    });

    await request(app).post(`/v1/calls/${call.id}/end`).set(auth(tokenA)).expect(200);
  });

  it('marks unanswered rings as missed after the ring window', async () => {
    const created = await request(app)
      .post('/v1/calls')
      .set(auth(tokenB))
      .send({ conversationId: convAB, kind: 'AUDIO' })
      .expect(201);
    const callId = created.body.data.call.id as string;

    await prisma.call.update({
      where: { id: callId },
      data: { ringExpiresAt: new Date(Date.now() - 1_000) },
    });

    const swept = await sweepRingingCalls();
    expect(swept.map((call) => call.id)).toContain(callId);

    const missed = await request(app)
      .get(`/v1/calls/${callId}`)
      .set(auth(tokenA))
      .expect(200);
    expect(missed.body.data.call).toMatchObject({
      status: 'MISSED',
      endReason: 'TIMEOUT',
    });
  });

  it('reaps calls left over from a restart', async () => {
    // Seed through the service: the REST invite route is rate limited per suite run.
    const ringing = await createCall(userAId, { conversationId: convAB, kind: 'AUDIO' });
    const active = await createCall(userBId, { conversationId: convABC, kind: 'VIDEO' });
    await accept(userCId, active.id);

    const reaped = await reapInterruptedCalls();
    expect(reaped).toBeGreaterThanOrEqual(2);

    const ringingRow = await prisma.call.findUniqueOrThrow({
      where: { id: ringing.id },
    });
    expect(ringingRow).toMatchObject({ status: 'MISSED', endReason: 'NETWORK' });

    const activeRow = await prisma.call.findUniqueOrThrow({ where: { id: active.id } });
    expect(activeRow).toMatchObject({ status: 'ENDED', endReason: 'NETWORK' });
    expect(activeRow.durationSeconds).toBeTypeOf('number');
  });

  it('reports group calls as SFU and refuses a token when LiveKit is unset', async () => {
    const created = await request(app)
      .post('/v1/calls')
      .set(auth(tokenB))
      .send({ conversationId: convABC, kind: 'VIDEO' })
      .expect(201);
    const call = created.body.data.call;
    expect(call).toMatchObject({ scope: 'GROUP', transport: 'SFU' });
    expect(call.participants).toHaveLength(3);

    const denied = await request(app)
      .post(`/v1/calls/${call.id}/token`)
      .set(auth(tokenC))
      .expect(400);
    expect(denied.body.error.message).toContain('not configured');
  });

  it('lets a member join a running group call after the ring is over', async () => {
    const group = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenA))
      .send({ type: 'GROUP', title: `Late join ${suffix}`, memberIds: [userBId, userCId] })
      .expect(201);
    const conversationId = group.body.data.conversation.id as string;
    createdConversations.push(conversationId);

    const call = await createCall(userAId, { conversationId, kind: 'AUDIO' });
    await accept(userBId, call.id);
    const declined = await decline(userCId, call.id);
    expect(declined.status).toBe('ACTIVE');

    // C refused the ring, but the room is still open: the conversation reports
    // it and accept re-seats the member.
    expect((await activeForConversation(userCId, conversationId))?.id).toBe(call.id);
    const joined = await accept(userCId, call.id);
    expect(joined.participants.find((row) => row.userId === userCId)?.state).toBe('JOINED');

    // This is what the socket pushes to every tab, conversation open or not.
    expect((await joinableGroupCalls(userCId)).map((row) => row.id)).toContain(call.id);

    // A running direct call belongs to its two peers and is not joinable.
    const direct = await createCall(userAId, { conversationId: convAB, kind: 'AUDIO' });
    await accept(userBId, direct.id);
    expect(await activeForConversation(userBId, convAB)).toBeNull();
    expect(
      (await joinableGroupCalls(userBId)).map((row) => row.conversationId),
    ).not.toContain(convAB);

    await leave(userAId, direct.id);
    await leave(userBId, direct.id);
    for (const userId of [userAId, userBId, userCId]) await leave(userId, call.id);
  });

  it('issues short-lived TURN credentials the coturn secret can verify', async () => {
    const list = await request(app).get('/v1/calls').set(auth(tokenA)).expect(200);
    const callId = list.body.data.calls[0].id as string;

    const response = await request(app)
      .get(`/v1/calls/${callId}`)
      .set(auth(tokenA))
      .expect(200);

    const turn = response.body.data.turn;
    expect(turn).not.toBeNull();
    expect(turn.urls).toEqual(['turn:127.0.0.1:3478', 'stun:127.0.0.1:3478']);
    expect(turn.username).toMatch(/^\d{10}:/);
    expect(turn.username.endsWith(`:${userAId}`)).toBe(true);

    const expiry = Number(turn.username.split(':')[0]);
    const remaining = expiry - Math.floor(Date.now() / 1000);
    expect(remaining).toBeGreaterThan(590);
    expect(remaining).toBeLessThanOrEqual(600);

    const expected = createHmac('sha1', process.env.TURN_SECRET!)
      .update(turn.username)
      .digest('base64');
    expect(turn.credential).toBe(expected);
    expect(Date.parse(turn.expiresAt)).toBe(expiry * 1000);
  });

  it('paginates call history with a cursor', async () => {
    const first = await request(app).get('/v1/calls?limit=2').set(auth(tokenB)).expect(200);
    expect(first.body.data.calls).toHaveLength(2);
    expect(first.body.data.hasMore).toBe(true);
    expect(first.body.data.nextCursor).toBeTypeOf('string');

    const second = await request(app)
      .get(`/v1/calls?limit=2&before=${first.body.data.nextCursor}`)
      .set(auth(tokenB))
      .expect(200);
    expect(second.body.data.calls.length).toBeGreaterThan(0);
    expect(second.body.data.calls[0].id).not.toBe(first.body.data.calls[0].id);
  });

  it('rejects malformed calls and unknown ids', async () => {
    await request(app)
      .post('/v1/calls')
      .set(auth(tokenA))
      .send({ conversationId: convAB, kind: 'HOLOGRAM' })
      .expect(400);
    await request(app)
      .post('/v1/calls')
      .set(auth(tokenB))
      .send({ conversationId: convAB })
      .expect(201); // kind defaults to AUDIO

    await request(app).get('/v1/calls/does-not-exist').set(auth(tokenA)).expect(404);
    await request(app).post('/v1/calls/does-not-exist/end').set(auth(tokenA)).expect(404);
  });

  it('exposes unique participant and initiator ids for the client', async () => {
    const list = await request(app).get('/v1/calls').set(auth(tokenC)).expect(200);
    expect(list.body.data.calls.length).toBeGreaterThanOrEqual(1);
    for (const call of list.body.data.calls) {
      const ids = call.participants.map((p: { userId: string }) => p.userId);
      expect(new Set(ids).size).toBe(ids.length);
      expect([userAId, userBId, userCId]).toContain(call.initiatorId);
    }
  });
});
