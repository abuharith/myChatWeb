import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io-client';
import type { ReactionToggleAck, ReactionUpdatedUpdate } from '@voidlink/shared';

// Reactions over the real app, database and sockets: toggle on/off, grouped
// counts, membership, tombstones, blocks and the live broadcast.
const { default: request } = await import('supertest');
const { createServer } = await import('node:http');
const { io: ioClient } = await import('socket.io-client');
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');
const { createSocketServers } = await import('../src/sockets');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const userA = {
  username: `react_a_${suffix}`,
  displayName: 'React Ashka',
  email: `react_a_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userB = {
  username: `react_b_${suffix}`,
  displayName: 'React Rune',
  email: `react_b_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userC = {
  username: `react_c_${suffix}`,
  displayName: 'React Sable',
  email: `react_c_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};

let tokenA = '';
let tokenB = '';
let tokenC = '';
let idA = '';
let idB = '';
let idC = '';
let conversationId = '';
let httpServer: HttpServer;
let port = 0;
const sockets: Socket[] = [];

function nextEvent<T>(socket: Socket, event: string, ms = 1_500): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      resolve(null);
    }, ms);
    const handler = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, handler);
  });
}

async function connect(token: string): Promise<Socket> {
  const socket = ioClient(`http://127.0.0.1:${port}/chat`, {
    auth: { token },
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
  });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', (error) => reject(error));
  });
  // The conversation room is joined right after connect; give it a moment.
  socket.emit('conversation:join', { conversationId });
  await new Promise((resolve) => setTimeout(resolve, 150));
  return socket;
}

function toggleAck(socket: Socket, messageId: string, emoji: string): Promise<ReactionToggleAck> {
  return new Promise((resolve) => {
    socket.emit('reaction:toggle', { messageId, emoji }, (ack: ReactionToggleAck) => resolve(ack));
  });
}

async function send(text: string): Promise<string> {
  const response = await request(app)
    .post(`/v1/conversations/${conversationId}/messages`)
    .set(auth(tokenA))
    .send({ clientId: crypto.randomUUID(), type: 'TEXT', body: text })
    .expect(201);
  return response.body.data.message.id as string;
}

describe('message reactions', () => {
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
    idA = a.body.data.user.id;
    idB = b.body.data.user.id;
    idC = c.body.data.user.id;

    const direct = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenA))
      .send({ type: 'DIRECT', participantId: idB })
      .expect(201);
    conversationId = direct.body.data.conversation.id;

    httpServer = createServer(app);
    createSocketServers(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    port = (httpServer.address() as AddressInfo).port;
  }, 60_000);

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await prisma.session.deleteMany({ where: { userId: { in: [idA, idB, idC] } } });
    await prisma.conversation.deleteMany({ where: { id: conversationId } });
    await prisma.user.deleteMany({
      where: { username: { in: [userA.username, userB.username, userC.username] } },
    });
    await prisma.$disconnect();
  });

  it('adds a reaction, then removes it on a second toggle', async () => {
    const messageId = await send('toggle target');

    const added = await request(app)
      .post(`/v1/messages/${messageId}/reactions`)
      .set(auth(tokenB))
      .send({ emoji: '👍' })
      .expect(200);

    expect(added.body.data.reactions).toEqual([
      { emoji: '👍', count: 1, users: [{ id: idB, displayName: 'React Rune' }] },
    ]);

    const removed = await request(app)
      .post(`/v1/messages/${messageId}/reactions`)
      .set(auth(tokenB))
      .send({ emoji: '👍' })
      .expect(200);

    expect(removed.body.data.reactions).toEqual([]);
  });

  it('refuses an emoji outside the palette', async () => {
    const messageId = await send('palette target');
    const response = await request(app)
      .post(`/v1/messages/${messageId}/reactions`)
      .set(auth(tokenB))
      .send({ emoji: '🍕' })
      .expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('groups two users on one emoji and lists them in a fetched page', async () => {
    const messageId = await send('group target');

    await request(app)
      .post(`/v1/messages/${messageId}/reactions`)
      .set(auth(tokenA))
      .send({ emoji: '❤️' })
      .expect(200);
    const both = await request(app)
      .post(`/v1/messages/${messageId}/reactions`)
      .set(auth(tokenB))
      .send({ emoji: '❤️' })
      .expect(200);

    expect(both.body.data.reactions).toEqual([
      {
        emoji: '❤️',
        count: 2,
        users: [
          { id: idA, displayName: 'React Ashka' },
          { id: idB, displayName: 'React Rune' },
        ],
      },
    ]);

    const page = await request(app)
      .get(`/v1/conversations/${conversationId}/messages`)
      .set(auth(tokenB))
      .expect(200);
    const stored = page.body.data.messages.find(
      (row: { id: string }) => row.id === messageId,
    );
    expect(stored.reactions).toEqual(both.body.data.reactions);

    const afterDelete = await request(app)
      .delete(`/v1/messages/${messageId}/reactions/${encodeURIComponent('❤️')}`)
      .set(auth(tokenA))
      .expect(200);
    expect(afterDelete.body.data.reactions).toEqual([
      { emoji: '❤️', count: 1, users: [{ id: idB, displayName: 'React Rune' }] },
    ]);
  });

  it('refuses an account outside the conversation', async () => {
    const messageId = await send('outsider target');

    const add = await request(app)
      .post(`/v1/messages/${messageId}/reactions`)
      .set(auth(tokenC))
      .send({ emoji: '😂' })
      .expect(403);
    expect(add.body.error.code).toBe('FORBIDDEN');

    const remove = await request(app)
      .delete(`/v1/messages/${messageId}/reactions/${encodeURIComponent('😂')}`)
      .set(auth(tokenC))
      .expect(403);
    expect(remove.body.error.code).toBe('FORBIDDEN');
  });

  it('refuses a tombstoned message', async () => {
    const messageId = await send('to be tombstoned');
    await request(app)
      .delete(`/v1/messages/${messageId}`)
      .set(auth(tokenA))
      .send({ scope: 'everyone' })
      .expect(200);

    const response = await request(app)
      .post(`/v1/messages/${messageId}/reactions`)
      .set(auth(tokenB))
      .send({ emoji: '🔥' })
      .expect(400);
    expect(response.body.error.code).toBe('BAD_REQUEST');
  });

  it('refuses a blocked direct chat', async () => {
    const messageId = await send('blocked target');
    await request(app)
      .post('/v1/contacts/blocks')
      .set(auth(tokenB))
      .send({ userId: idA })
      .expect((res) => {
        if (res.status >= 300) throw new Error(`block failed: ${res.status}`);
      });

    const response = await request(app)
      .post(`/v1/messages/${messageId}/reactions`)
      .set(auth(tokenA))
      .send({ emoji: '🎉' })
      .expect(403);
    expect(response.body.error.code).toBe('FORBIDDEN');

    await request(app).delete(`/v1/contacts/blocks/${idA}`).set(auth(tokenB)).expect(200);
  });

  it('broadcasts reaction:updated to the other participant over the socket', async () => {
    const messageId = await send('socket target');
    const socketA = await connect(tokenA);
    const socketB = await connect(tokenB);

    const received = nextEvent<ReactionUpdatedUpdate>(socketB, 'reaction:updated');
    const ack = await toggleAck(socketA, messageId, '🙏');

    expect(ack.ok).toBe(true);
    expect(ack.reactions).toEqual([
      { emoji: '🙏', count: 1, users: [{ id: idA, displayName: 'React Ashka' }] },
    ]);

    const update = await received;
    expect(update).toEqual({
      messageId,
      conversationId,
      reactions: [{ emoji: '🙏', count: 1, users: [{ id: idA, displayName: 'React Ashka' }] }],
    });

    const refused = await toggleAck(socketA, messageId, '🍕');
    expect(refused.ok).toBe(false);
    expect(refused.error).toBe('Invalid reaction');
  });
});
