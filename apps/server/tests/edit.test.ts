import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io-client';
import type { MessageDTO, MessageEditAck } from '@voidlink/shared';

// Message edit over the real app, database and sockets: own text only, history
// row, refusals for other users, tombstones, media, encrypted text and blocks,
// plus the live message:update broadcast.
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
  username: `edit_a_${suffix}`,
  displayName: 'Edit Ashka',
  email: `edit_a_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userB = {
  username: `edit_b_${suffix}`,
  displayName: 'Edit Rune',
  email: `edit_b_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userC = {
  username: `edit_c_${suffix}`,
  displayName: 'Edit Sable',
  email: `edit_c_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};

let tokenA = '';
let tokenB = '';
let tokenC = '';
let idA = '';
let idB = '';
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
  socket.emit('conversation:join', { conversationId });
  await new Promise((resolve) => setTimeout(resolve, 150));
  return socket;
}

function editAck(socket: Socket, messageId: string, body: string): Promise<MessageEditAck> {
  return new Promise((resolve) => {
    socket.emit('message:edit', { messageId, body }, (ack: MessageEditAck) => resolve(ack));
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

describe('message edit', () => {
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
    await prisma.session.deleteMany({ where: { userId: { in: [idA, idB] } } });
    await prisma.conversation.deleteMany({ where: { id: conversationId } });
    await prisma.user.deleteMany({
      where: { username: { in: [userA.username, userB.username, userC.username] } },
    });
    await prisma.$disconnect();
  });

  it('edits an own text message, sets editedAt, keeps the old body and shows it in a fetched page', async () => {
    const messageId = await send('first draft');

    const response = await request(app)
      .patch(`/v1/messages/${messageId}`)
      .set(auth(tokenA))
      .send({ body: '  second draft  ' })
      .expect(200);

    const message = response.body.data.message as MessageDTO;
    expect(message.body).toBe('second draft');
    expect(message.editedAt).not.toBeNull();

    const history = await prisma.messageEdit.findMany({
      where: { messageId },
      orderBy: { createdAt: 'asc' },
    });
    expect(history).toHaveLength(1);
    expect(history[0]!.previousBody).toBe('first draft');
    expect(history[0]!.editorId).toBe(idA);

    const page = await request(app)
      .get(`/v1/conversations/${conversationId}/messages`)
      .set(auth(tokenB))
      .expect(200);
    const stored = page.body.data.messages.find(
      (row: { id: string }) => row.id === messageId,
    );
    expect(stored.body).toBe('second draft');
    expect(stored.editedAt).toBe(message.editedAt);
  });

  it('refuses an edit by another member and by an outsider', async () => {
    const messageId = await send('only mine to edit');

    const other = await request(app)
      .patch(`/v1/messages/${messageId}`)
      .set(auth(tokenB))
      .send({ body: 'not yours' })
      .expect(403);
    expect(other.body.error.code).toBe('FORBIDDEN');

    const outsider = await request(app)
      .patch(`/v1/messages/${messageId}`)
      .set(auth(tokenC))
      .send({ body: 'not in this chat' })
      .expect(404);
    expect(outsider.body.error.code).toBe('NOT_FOUND');
  });

  it('refuses a tombstone, a non-text message, an encrypted message and a blank body', async () => {
    const tombstoned = await send('to be deleted');
    await request(app)
      .delete(`/v1/messages/${tombstoned}`)
      .set(auth(tokenA))
      .send({ scope: 'everyone' })
      .expect(200);
    const deleted = await request(app)
      .patch(`/v1/messages/${tombstoned}`)
      .set(auth(tokenA))
      .send({ body: 'too late' })
      .expect(400);
    expect(deleted.body.error.code).toBe('BAD_REQUEST');

    const media = await prisma.message.create({
      data: {
        conversationId,
        senderId: idA,
        clientId: crypto.randomUUID(),
        type: 'IMAGE',
        body: 'a photo',
      },
    });
    const mediaEdit = await request(app)
      .patch(`/v1/messages/${media.id}`)
      .set(auth(tokenA))
      .send({ body: 'new caption' })
      .expect(400);
    expect(mediaEdit.body.error.code).toBe('BAD_REQUEST');

    const encrypted = await prisma.message.create({
      data: {
        conversationId,
        senderId: idA,
        clientId: crypto.randomUUID(),
        type: 'TEXT',
        body: 'ciphertext blob',
        encrypted: true,
      },
    });
    const encryptedEdit = await request(app)
      .patch(`/v1/messages/${encrypted.id}`)
      .set(auth(tokenA))
      .send({ body: 'new ciphertext' })
      .expect(400);
    expect(encryptedEdit.body.error.code).toBe('BAD_REQUEST');

    const blank = await send('stays as written');
    const blankEdit = await request(app)
      .patch(`/v1/messages/${blank}`)
      .set(auth(tokenA))
      .send({ body: '   ' })
      .expect(400);
    expect(blankEdit.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('refuses a blocked direct chat', async () => {
    const messageId = await send('blocked edit target');
    await request(app)
      .post('/v1/contacts/blocks')
      .set(auth(tokenB))
      .send({ userId: idA })
      .expect(201);

    const response = await request(app)
      .patch(`/v1/messages/${messageId}`)
      .set(auth(tokenA))
      .send({ body: 'cannot change this' })
      .expect(403);
    expect(response.body.error.code).toBe('FORBIDDEN');

    await request(app).delete(`/v1/contacts/blocks/${idA}`).set(auth(tokenB)).expect(200);
  });

  it('acknowledges message:edit on the socket and broadcasts message:update to both users', async () => {
    const messageId = await send('socket draft');
    const socketA = await connect(tokenA);
    const socketB = await connect(tokenB);

    const received = nextEvent<MessageDTO>(socketB, 'message:update');
    const ack = await editAck(socketA, messageId, 'socket final');

    expect(ack.ok).toBe(true);
    expect(ack.message?.body).toBe('socket final');
    expect(ack.message?.editedAt).not.toBeNull();

    const update = await received;
    expect(update).toEqual(ack.message);

    const refused = await editAck(socketA, messageId, '   ');
    expect(refused.ok).toBe(false);
    expect(refused.error).toBe('Invalid edit');
  });
});
