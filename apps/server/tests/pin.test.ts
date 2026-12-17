import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io-client';
import type { MessageDTO, MessagePinAck } from '@voidlink/shared';

// Message pins over the real app, database and sockets: shared pins, newest
// first, refusals, the 50-pin cap, delete clearing a pin and broadcast.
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
  username: `pin_a_${suffix}`,
  displayName: 'Pin Ashka',
  email: `pin_a_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userB = {
  username: `pin_b_${suffix}`,
  displayName: 'Pin Rune',
  email: `pin_b_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userC = {
  username: `pin_c_${suffix}`,
  displayName: 'Pin Sable',
  email: `pin_c_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};

let tokenA = '';
let tokenB = '';
let tokenC = '';
let idA = '';
let idB = '';
let idC = '';
let chatAB = '';
let chatAC = '';
let groupId = '';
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

async function connect(token: string, room: string): Promise<Socket> {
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
  socket.emit('conversation:join', { conversationId: room });
  await new Promise((resolve) => setTimeout(resolve, 150));
  return socket;
}

function pinAck(socket: Socket, messageId: string, pinned: boolean): Promise<MessagePinAck> {
  return new Promise((resolve) => {
    socket.emit('message:pin', { messageId, pinned }, (ack: MessagePinAck) => resolve(ack));
  });
}

async function send(
  token: string,
  conversationId: string,
  text: string,
): Promise<string> {
  const response = await request(app)
    .post(`/v1/conversations/${conversationId}/messages`)
    .set(auth(token))
    .send({ clientId: crypto.randomUUID(), type: 'TEXT', body: text })
    .expect(201);
  return response.body.data.message.id as string;
}

describe('message pin', () => {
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

    const ab = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenA))
      .send({ type: 'DIRECT', participantId: idB })
      .expect(201);
    chatAB = ab.body.data.conversation.id;

    const ac = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenA))
      .send({ type: 'DIRECT', participantId: idC })
      .expect(201);
    chatAC = ac.body.data.conversation.id;

    const group = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenA))
      .send({ type: 'GROUP', title: 'Pin Crew', memberIds: [idB, idC] })
      .expect(201);
    groupId = group.body.data.conversation.id;
    // Group pinning belongs to the owner and admins; B is an admin here.
    await prisma.participant.update({
      where: { conversationId_userId: { conversationId: groupId, userId: idB } },
      data: { role: 'ADMIN' },
    });

    httpServer = createServer(app);
    createSocketServers(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    port = (httpServer.address() as AddressInfo).port;
  }, 60_000);

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await prisma.session.deleteMany({ where: { userId: { in: [idA, idB, idC] } } });
    await prisma.conversation.deleteMany({ where: { id: { in: [chatAB, chatAC, groupId] } } });
    await prisma.user.deleteMany({
      where: { username: { in: [userA.username, userB.username, userC.username] } },
    });
    await prisma.$disconnect();
  });

  it('pins a message for the whole chat and lists pins newest first', async () => {
    const first = await send(tokenB, groupId, 'first pin in the group');
    const pinnedFirst = await request(app)
      .post(`/v1/messages/${first}/pin`)
      .set(auth(tokenA))
      .send({ pinned: true })
      .expect(200);
    expect(pinnedFirst.body.data.message).toMatchObject({ id: first, pinned: true });

    // Another member sees the shared flag on the page.
    const page = await request(app)
      .get(`/v1/conversations/${groupId}/messages`)
      .set(auth(tokenC))
      .expect(200);
    const shown = page.body.data.messages.find((row: { id: string }) => row.id === first);
    expect(shown.pinned).toBe(true);

    const second = await send(tokenA, groupId, 'second pin in the group');
    await request(app)
      .post(`/v1/messages/${second}/pin`)
      .set(auth(tokenB))
      .send({ pinned: true })
      .expect(200);

    const listed = await request(app)
      .get(`/v1/conversations/${groupId}/pinned`)
      .set(auth(tokenC))
      .expect(200);
    const messages = listed.body.data.messages as MessageDTO[];
    expect(messages.map((row) => row.id)).toEqual([second, first]);
    expect(messages.every((row) => row.pinned)).toBe(true);

    const stored = await prisma.message.findUnique({ where: { id: first } });
    expect(stored?.pinnedById).toBe(idA);
    expect(stored?.pinnedAt).not.toBeNull();

    // Leave just one pin for the next tests.
    await request(app)
      .post(`/v1/messages/${first}/pin`)
      .set(auth(tokenA))
      .send({ pinned: false })
      .expect(200);
  });

  it('unpins a message and treats unpinning an unpinned message as a no-op', async () => {
    const id = await send(tokenB, groupId, 'pin then unpin');
    await request(app)
      .post(`/v1/messages/${id}/pin`)
      .set(auth(tokenA))
      .send({ pinned: true })
      .expect(200);

    const unpinned = await request(app)
      .post(`/v1/messages/${id}/pin`)
      .set(auth(tokenA))
      .send({ pinned: false })
      .expect(200);
    expect(unpinned.body.data.message).toMatchObject({ id, pinned: false });

    const stored = await prisma.message.findUnique({ where: { id } });
    expect(stored?.pinnedAt).toBeNull();
    expect(stored?.pinnedById).toBeNull();

    const listed = await request(app)
      .get(`/v1/conversations/${groupId}/pinned`)
      .set(auth(tokenA))
      .expect(200);
    expect(listed.body.data.messages.map((row: { id: string }) => row.id)).not.toContain(id);

    const again = await request(app)
      .post(`/v1/messages/${id}/pin`)
      .set(auth(tokenB))
      .send({ pinned: false })
      .expect(200);
    expect(again.body.data.message.pinned).toBe(false);
  });

  it('refuses a missing id, an outsider, a hidden message and unsupported messages', async () => {
    const missing = await request(app)
      .post('/v1/messages/does-not-exist/pin')
      .set(auth(tokenA))
      .send({ pinned: true })
      .expect(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');

    const own = await send(tokenB, chatAB, 'message in AB');
    const outsider = await request(app)
      .post(`/v1/messages/${own}/pin`)
      .set(auth(tokenC))
      .send({ pinned: true })
      .expect(404);
    expect(outsider.body.error.code).toBe('NOT_FOUND');

    // Hidden for me: B hides their own message, then cannot pin it.
    await request(app)
      .delete(`/v1/messages/${own}`)
      .set(auth(tokenB))
      .send({ scope: 'me' })
      .expect(200);
    const hidden = await request(app)
      .post(`/v1/messages/${own}/pin`)
      .set(auth(tokenB))
      .send({ pinned: true })
      .expect(404);
    expect(hidden.body.error.code).toBe('NOT_FOUND');

    const removed = await send(tokenB, chatAB, 'to be removed');
    await request(app)
      .delete(`/v1/messages/${removed}`)
      .set(auth(tokenB))
      .send({ scope: 'everyone' })
      .expect(200);
    const tombstone = await request(app)
      .post(`/v1/messages/${removed}/pin`)
      .set(auth(tokenA))
      .send({ pinned: true })
      .expect(400);
    expect(tombstone.body.error.code).toBe('BAD_REQUEST');

    const viewOnce = await prisma.message.create({
      data: {
        conversationId: chatAB,
        senderId: idB,
        clientId: crypto.randomUUID(),
        type: 'TEXT',
        body: 'burns after reading',
        viewOnce: true,
      },
    });
    const viewOnceResponse = await request(app)
      .post(`/v1/messages/${viewOnce.id}/pin`)
      .set(auth(tokenA))
      .send({ pinned: true })
      .expect(400);
    expect(viewOnceResponse.body.error.code).toBe('BAD_REQUEST');

    const encrypted = await prisma.message.create({
      data: {
        conversationId: chatAB,
        senderId: idB,
        clientId: crypto.randomUUID(),
        type: 'TEXT',
        body: 'ciphertext only',
        encrypted: true,
      },
    });
    const encryptedResponse = await request(app)
      .post(`/v1/messages/${encrypted.id}/pin`)
      .set(auth(tokenA))
      .send({ pinned: true })
      .expect(400);
    expect(encryptedResponse.body.error.code).toBe('BAD_REQUEST');

    const system = await prisma.message.create({
      data: {
        conversationId: chatAB,
        senderId: idB,
        clientId: crypto.randomUUID(),
        type: 'SYSTEM',
        body: 'system note',
      },
    });
    const systemResponse = await request(app)
      .post(`/v1/messages/${system.id}/pin`)
      .set(auth(tokenA))
      .send({ pinned: true })
      .expect(400);
    expect(systemResponse.body.error.code).toBe('BAD_REQUEST');

    const blank = await request(app)
      .post(`/v1/messages/${own}/pin`)
      .set(auth(tokenA))
      .send({})
      .expect(400);
    expect(blank.body.error.code).toBe('VALIDATION_ERROR');

    // An outsider cannot read the pinned list either.
    const listOutsider = await request(app)
      .get(`/v1/conversations/${chatAB}/pinned`)
      .set(auth(tokenC))
      .expect(404);
    expect(listOutsider.body.error.code).toBe('NOT_FOUND');
  });

  it('caps a chat at 50 pins', async () => {
    const pinnedAt = new Date();
    await prisma.message.createMany({
      data: Array.from({ length: 50 }, (_, index) => ({
        conversationId: chatAC,
        senderId: idA,
        clientId: crypto.randomUUID(),
        type: 'TEXT' as const,
        body: `pin ${index + 1}`,
        pinnedAt,
        pinnedById: idA,
      })),
    });

    const extra = await send(tokenA, chatAC, 'one pin too many');
    const full = await request(app)
      .post(`/v1/messages/${extra}/pin`)
      .set(auth(tokenA))
      .send({ pinned: true })
      .expect(400);
    expect(full.body.error.code).toBe('BAD_REQUEST');

    const firstPin = await prisma.message.findFirst({
      where: { conversationId: chatAC, pinnedAt: { not: null } },
      select: { id: true },
    });
    await request(app)
      .post(`/v1/messages/${firstPin!.id}/pin`)
      .set(auth(tokenA))
      .send({ pinned: false })
      .expect(200);

    const nowRoom = await request(app)
      .post(`/v1/messages/${extra}/pin`)
      .set(auth(tokenA))
      .send({ pinned: true })
      .expect(200);
    expect(nowRoom.body.data.message.pinned).toBe(true);

    const listed = await request(app)
      .get(`/v1/conversations/${chatAC}/pinned`)
      .set(auth(tokenA))
      .expect(200);
    expect(listed.body.data.messages).toHaveLength(50);
    expect(listed.body.data.messages[0].id).toBe(extra);
  });

  it('clears a pin when the message is deleted for everyone', async () => {
    const id = await send(tokenB, groupId, 'pin then delete');
    await request(app)
      .post(`/v1/messages/${id}/pin`)
      .set(auth(tokenA))
      .send({ pinned: true })
      .expect(200);

    await request(app)
      .delete(`/v1/messages/${id}`)
      .set(auth(tokenB))
      .send({ scope: 'everyone' })
      .expect(200);

    const stored = await prisma.message.findUnique({ where: { id } });
    expect(stored?.pinnedAt).toBeNull();
    expect(stored?.pinnedById).toBeNull();

    const listed = await request(app)
      .get(`/v1/conversations/${groupId}/pinned`)
      .set(auth(tokenA))
      .expect(200);
    expect(listed.body.data.messages.map((row: { id: string }) => row.id)).not.toContain(id);

    const page = await request(app)
      .get(`/v1/conversations/${groupId}/messages`)
      .set(auth(tokenA))
      .expect(200);
    const tombstone = page.body.data.messages.find((row: { id: string }) => row.id === id);
    expect(tombstone.pinned).toBe(false);
  });

  it('acknowledges message:pin on the socket and broadcasts message:update to the room', async () => {
    const id = await send(tokenB, groupId, 'socket pin source');
    const socketA = await connect(tokenA, groupId);
    const socketB = await connect(tokenB, groupId);

    const received = nextEvent<MessageDTO>(socketB, 'message:update');
    const ack = await pinAck(socketA, id, true);

    expect(ack.ok).toBe(true);
    expect(ack.message).toMatchObject({ id, pinned: true });

    const update = await received;
    expect(update).toEqual(ack.message);

    const unpinReceived = nextEvent<MessageDTO>(socketB, 'message:update');
    const unpinAck = await pinAck(socketA, id, false);
    expect(unpinAck.ok).toBe(true);
    expect(unpinAck.message).toMatchObject({ id, pinned: false });
    expect(await unpinReceived).toEqual(unpinAck.message);

    const invalid = await new Promise<MessagePinAck>((resolve) => {
      socketA.emit('message:pin', { messageId: id }, (result: MessagePinAck) => resolve(result));
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.error).toBe('Invalid pin');
  });
});
