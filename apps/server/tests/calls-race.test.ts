import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const { default: request } = await import('supertest');
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const caller = {
  username: `race_a_${suffix}`,
  displayName: 'Race Ashka',
  email: `race_a_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const callee = {
  username: `race_b_${suffix}`,
  displayName: 'Race Rune',
  email: `race_b_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};

let token = '';
let conversationId = '';

describe('one live call per conversation', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({
      where: { username: { in: [caller.username, callee.username] } },
    });

    const a = await request(app).post('/v1/auth/register').send(caller).expect(201);
    const b = await request(app).post('/v1/auth/register').send(callee).expect(201);
    token = a.body.data.accessToken;

    const conversation = await request(app)
      .post('/v1/conversations')
      .set(auth(token))
      .send({ type: 'DIRECT', participantId: b.body.data.user.id })
      .expect(201);
    conversationId = conversation.body.data.conversation.id;
  }, 60_000);

  afterAll(async () => {
    await prisma.call.deleteMany({ where: { conversationId } });
    await prisma.conversation.deleteMany({ where: { id: conversationId } });
    await prisma.user.deleteMany({
      where: { username: { in: [caller.username, callee.username] } },
    });
    await prisma.$disconnect();
  });

  it('has the guard index from the migration', async () => {
    const rows = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes
      WHERE tablename = 'calls' AND indexname = 'calls_conversation_live_key'
    `;
    expect(rows).toHaveLength(1);
  });

  it('turns two simultaneous creates into one live call and one conflict', async () => {
    const send = () =>
      request(app)
        .post('/v1/calls')
        .set(auth(token))
        .send({ conversationId, kind: 'AUDIO' });

    const responses = await Promise.all([send(), send()]);
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([201, 409]);

    const rejected = responses.find((response) => response.status === 409);
    expect(rejected?.body.error.code).toBe('CONFLICT');

    const live = await prisma.call.count({
      where: { conversationId, status: { in: ['RINGING', 'ACTIVE'] } },
    });
    expect(live).toBe(1);

    // The losing transaction rolled back its CALL message too.
    const callMessages = await prisma.message.count({
      where: { conversationId, type: 'CALL' },
    });
    expect(callMessages).toBe(1);
  });
});
