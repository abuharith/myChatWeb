import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const userA = {
  username: `page_a_${suffix}`,
  displayName: 'Page Ashka',
  email: `page_a_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userB = {
  username: `page_b_${suffix}`,
  displayName: 'Page Rune',
  email: `page_b_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userC = {
  username: `page_c_${suffix}`,
  displayName: 'Page Vex',
  email: `page_c_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};

let tokenA = '';
let tokenB = '';
let tokenC = '';
let conversationId = '';
const seqs: string[] = [];
const bodies: string[] = [];

describe('message timeline pagination', () => {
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

    const created = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenA))
      .send({ type: 'DIRECT', participantId: b.body.data.user.id })
      .expect(201);
    conversationId = created.body.data.conversation.id;

    for (let index = 1; index <= 5; index += 1) {
      const body = `timeline message ${index}`;
      const sent = await request(app)
        .post(`/v1/conversations/${conversationId}/messages`)
        .set(auth(tokenA))
        .send({ clientId: crypto.randomUUID(), type: 'TEXT', body })
        .expect(201);
      bodies.push(body);
      seqs.push(sent.body.data.message.seq);
    }
  }, 60_000);

  afterAll(async () => {
    await prisma.conversation.deleteMany({ where: { id: conversationId } });
    await prisma.user.deleteMany({
      where: { username: { in: [userA.username, userB.username, userC.username] } },
    });
    await prisma.$disconnect();
  });

  const page = (token: string, query: string) =>
    request(app).get(`/v1/conversations/${conversationId}/messages?${query}`).set(auth(token));

  it('returns the newest page oldest-first', async () => {
    const response = await page(tokenB, 'limit=2').expect(200);
    expect(response.body.data.messages.map((row: { body: string }) => row.body)).toEqual([
      bodies[3],
      bodies[4],
    ]);
    expect(response.body.data.hasMore).toBe(true);
  });

  it('pages forwards from a hit with after, oldest-first and without repeats', async () => {
    const first = await page(tokenA, `after=${seqs[1]}&limit=2`).expect(200);
    expect(first.body.data.messages.map((row: { body: string }) => row.body)).toEqual([
      bodies[2],
      bodies[3],
    ]);
    expect(first.body.data.hasMore).toBe(true);

    const second = await page(tokenA, `after=${seqs[3]}&limit=2`).expect(200);
    expect(second.body.data.messages.map((row: { body: string }) => row.body)).toEqual([bodies[4]]);
    expect(second.body.data.hasMore).toBe(false);

    const past = await page(tokenA, `after=${seqs[4]}`).expect(200);
    expect(past.body.data).toEqual({ messages: [], hasMore: false });
  });

  it('still pages backwards with before', async () => {
    const response = await page(tokenA, `before=${seqs[3]}&limit=2`).expect(200);
    expect(response.body.data.messages.map((row: { body: string }) => row.body)).toEqual([
      bodies[1],
      bodies[2],
    ]);
    expect(response.body.data.hasMore).toBe(true);
  });

  it('rejects a page that asks for both directions at once', async () => {
    const response = await page(tokenA, `before=${seqs[3]}&after=${seqs[1]}`).expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a non-numeric cursor in either direction', async () => {
    const backward = await page(tokenA, 'before=abc').expect(400);
    expect(backward.body.error.code).toBe('VALIDATION_ERROR');
    const forward = await page(tokenA, 'after=abc').expect(400);
    expect(forward.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('keeps outsiders out of the timeline in both directions', async () => {
    await page(tokenC, `after=${seqs[0]}`).expect(403);
    await page(tokenC, `before=${seqs[4]}`).expect(403);
  });
});
