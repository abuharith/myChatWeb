import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const userA = {
  username: `reply_a_${suffix}`,
  displayName: 'Reply Ashka',
  email: `reply_a_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userB = {
  username: `reply_b_${suffix}`,
  displayName: 'Reply Rune',
  email: `reply_b_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};

let tokenA = '';
let tokenB = '';
let conversationId = '';
let otherConversationId = '';
let originalId = '';

describe('message replies', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({
      where: { username: { in: [userA.username, userB.username] } },
    });

    const a = await request(app).post('/v1/auth/register').send(userA).expect(201);
    const b = await request(app).post('/v1/auth/register').send(userB).expect(201);
    tokenA = a.body.data.accessToken;
    tokenB = b.body.data.accessToken;

    const created = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenA))
      .send({ type: 'DIRECT', participantId: b.body.data.user.id })
      .expect(201);
    conversationId = created.body.data.conversation.id;

    // A second conversation to prove a reply target must live in the same thread.
    const other = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenA))
      .send({
        type: 'GROUP',
        title: 'Other thread',
        memberIds: [b.body.data.user.id],
      })
      .expect(201);
    otherConversationId = other.body.data.conversation.id;

    const sent = await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(tokenA))
      .send({ clientId: crypto.randomUUID(), type: 'TEXT', body: 'the original line' })
      .expect(201);
    originalId = sent.body.data.message.id;
  }, 60_000);

  afterAll(async () => {
    await prisma.conversation.deleteMany({
      where: { id: { in: [conversationId, otherConversationId] } },
    });
    await prisma.user.deleteMany({
      where: { username: { in: [userA.username, userB.username] } },
    });
    await prisma.$disconnect();
  });

  it('stores the reply target and returns the quoted preview', async () => {
    const response = await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(tokenB))
      .send({
        clientId: crypto.randomUUID(),
        type: 'TEXT',
        body: 'an answer',
        replyToId: originalId,
      })
      .expect(201);

    const message = response.body.data.message;
    expect(message.replyToId).toBe(originalId);
    expect(message.replyTo).toEqual({
      id: originalId,
      seq: expect.any(String),
      senderId: expect.any(String),
      senderName: 'Reply Ashka',
      type: 'TEXT',
      body: 'the original line',
      deleted: false,
    });
  });

  it('includes the quoted preview on a fetched page for the other reader', async () => {
    const response = await request(app)
      .get(`/v1/conversations/${conversationId}/messages`)
      .set(auth(tokenA))
      .expect(200);

    const reply = response.body.data.messages.find(
      (row: { body: string }) => row.body === 'an answer',
    );
    expect(reply.replyTo.body).toBe('the original line');
    expect(reply.replyTo.senderName).toBe('Reply Ashka');

    const original = response.body.data.messages.find(
      (row: { id: string }) => row.id === originalId,
    );
    expect(original.replyTo).toBeNull();
  });

  it('refuses a reply target in another conversation', async () => {
    const response = await request(app)
      .post(`/v1/conversations/${otherConversationId}/messages`)
      .set(auth(tokenB))
      .send({
        clientId: crypto.randomUUID(),
        type: 'TEXT',
        body: 'wrong thread',
        replyToId: originalId,
      })
      .expect(404);

    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('marks a quote as deleted when the original was deleted for everyone', async () => {
    const reply = await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(tokenB))
      .send({
        clientId: crypto.randomUUID(),
        type: 'TEXT',
        body: 'answering after the delete',
        replyToId: originalId,
      })
      .expect(201);
    expect(reply.body.data.message.replyTo.deleted).toBe(false);

    await request(app)
      .delete(`/v1/messages/${originalId}`)
      .set(auth(tokenA))
      .send({ scope: 'everyone' })
      .expect(200);

    const page = await request(app)
      .get(`/v1/conversations/${conversationId}/messages`)
      .set(auth(tokenB))
      .expect(200);
    const storedReply = page.body.data.messages.find(
      (row: { id: string }) => row.id === reply.body.data.message.id,
    );
    expect(storedReply.replyTo).toEqual({
      id: originalId,
      seq: expect.any(String),
      senderId: expect.any(String),
      senderName: 'Reply Ashka',
      type: 'TEXT',
      body: null,
      deleted: true,
    });
  });

  it('drops the quoted preview when the reply itself is deleted for everyone', async () => {
    const sent = await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(tokenB))
      .send({
        clientId: crypto.randomUUID(),
        type: 'TEXT',
        body: 'to be deleted',
        replyToId: originalId,
      })
      .expect(201);
    const replyId = sent.body.data.message.id;

    const deleted = await request(app)
      .delete(`/v1/messages/${replyId}`)
      .set(auth(tokenB))
      .send({ scope: 'everyone' })
      .expect(200);

    expect(deleted.body.data.message.deletedForEveryone).toBe(true);
    expect(deleted.body.data.message.replyTo).toBeNull();
    expect(deleted.body.data.message.body).toBeNull();
  });
});
