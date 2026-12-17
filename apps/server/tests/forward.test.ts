import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io-client';
import type { MessageDTO, MessageForwardAck } from '@voidlink/shared';

// Message forward over the real app, database and sockets: copies into direct
// chats and groups, attachment copies, what is dropped, refusals and broadcast.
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
  username: `fwd_a_${suffix}`,
  displayName: 'Fwd Ashka',
  email: `fwd_a_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userB = {
  username: `fwd_b_${suffix}`,
  displayName: 'Fwd Rune',
  email: `fwd_b_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userC = {
  username: `fwd_c_${suffix}`,
  displayName: 'Fwd Sable',
  email: `fwd_c_${suffix}@voidlink.test`,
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
let chatBC = '';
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

function forwardAck(
  socket: Socket,
  messageId: string,
  conversationIds: string[],
): Promise<MessageForwardAck> {
  return new Promise((resolve) => {
    socket.emit('message:forward', { messageId, conversationIds }, (ack: MessageForwardAck) =>
      resolve(ack),
    );
  });
}

async function sendFromB(text: string): Promise<string> {
  const response = await request(app)
    .post(`/v1/conversations/${chatAB}/messages`)
    .set(auth(tokenB))
    .send({ clientId: crypto.randomUUID(), type: 'TEXT', body: text })
    .expect(201);
  return response.body.data.message.id as string;
}

describe('message forward', () => {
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

    const bc = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenB))
      .send({ type: 'DIRECT', participantId: idC })
      .expect(201);
    chatBC = bc.body.data.conversation.id;

    const group = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenA))
      .send({ type: 'GROUP', title: 'Forward Crew', memberIds: [idB, idC] })
      .expect(201);
    groupId = group.body.data.conversation.id;

    httpServer = createServer(app);
    createSocketServers(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    port = (httpServer.address() as AddressInfo).port;
  }, 60_000);

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await prisma.session.deleteMany({ where: { userId: { in: [idA, idB, idC] } } });
    await prisma.conversation.deleteMany({
      where: { id: { in: [chatAB, chatAC, chatBC, groupId] } },
    });
    await prisma.user.deleteMany({
      where: { username: { in: [userA.username, userB.username, userC.username] } },
    });
    await prisma.$disconnect();
  });

  it('forwards a message into a direct chat and a group, with a stored source link', async () => {
    const sourceId = await sendFromB('forward me please');

    const response = await request(app)
      .post(`/v1/messages/${sourceId}/forward`)
      .set(auth(tokenA))
      .send({ conversationIds: [chatAC, groupId] })
      .expect(200);

    const copies = response.body.data.messages as MessageDTO[];
    expect(copies).toHaveLength(2);

    expect(copies[0]).toMatchObject({
      conversationId: chatAC,
      body: 'forward me please',
      type: 'TEXT',
      forwarded: true,
      editedAt: null,
      replyTo: null,
      replyToId: null,
      reactions: [],
    });
    expect(copies[0]!.sender?.id).toBe(idA);
    expect(copies[0]!.receipts).toEqual([{ userId: idC, state: 'SENT' }]);

    expect(copies[1]).toMatchObject({
      conversationId: groupId,
      body: 'forward me please',
      forwarded: true,
    });
    expect(copies[1]!.receipts.map((row) => row.userId).sort()).toEqual([idB, idC].sort());

    const stored = await prisma.message.findUnique({ where: { id: copies[0]!.id } });
    expect(stored?.forwardedFromId).toBe(sourceId);

    const source = await prisma.message.findUnique({ where: { id: sourceId } });
    expect(source?.forwardedFromId).toBeNull();

    const page = await request(app)
      .get(`/v1/conversations/${chatAC}/messages`)
      .set(auth(tokenC))
      .expect(200);
    const shown = page.body.data.messages.find((row: { id: string }) => row.id === copies[0]!.id);
    expect(shown.forwarded).toBe(true);
    expect(shown.body).toBe('forward me please');
  });

  it('copies attachments as new rows on the same stored file and drops replies and reactions', async () => {
    const originalId = await sendFromB('the one being replied to');
    const withAttachment = await prisma.message.create({
      data: {
        conversationId: chatAB,
        senderId: idB,
        clientId: crypto.randomUUID(),
        type: 'FILE',
        body: 'a shared file',
        replyToId: originalId,
        attachments: {
          create: {
            kind: 'FILE',
            storageKey: `forward-test/${suffix}/report.pdf`,
            bucket: 'voidlink-media',
            mimeType: 'application/pdf',
            sizeBytes: 1024n,
            checksum: 'abc123',
            scanStatus: 'CLEAN',
          },
        },
      },
      include: { attachments: true },
    });
    const sourceAttachment = withAttachment.attachments[0]!;

    await request(app)
      .post(`/v1/messages/${withAttachment.id}/reactions`)
      .set(auth(tokenB))
      .send({ emoji: '👍' })
      .expect(200);

    const response = await request(app)
      .post(`/v1/messages/${withAttachment.id}/forward`)
      .set(auth(tokenB))
      .send({ conversationIds: [chatBC] })
      .expect(200);

    const copy = response.body.data.messages[0] as MessageDTO & {
      attachments: Array<{ id: string; url: string | null }>;
    };
    expect(copy.replyToId).toBeNull();
    expect(copy.replyTo).toBeNull();
    expect(copy.reactions).toEqual([]);
    expect(copy.receipts).toEqual([{ userId: idC, state: 'SENT' }]);
    expect(copy.attachments).toHaveLength(1);
    expect(copy.attachments[0]!.id).not.toBe(sourceAttachment.id);

    const copiedAttachment = await prisma.attachment.findUnique({
      where: { id: copy.attachments[0]!.id },
    });
    expect(copiedAttachment).toMatchObject({
      messageId: copy.id,
      storageKey: sourceAttachment.storageKey,
      bucket: sourceAttachment.bucket,
      mimeType: 'application/pdf',
      checksum: 'abc123',
      viewOnce: false,
      openedAt: null,
      uploadId: null,
    });
  });

  it('refuses a tombstone, a view-once message, an encrypted message and a system message', async () => {
    const deletedId = await sendFromB('to be removed');
    await request(app)
      .delete(`/v1/messages/${deletedId}`)
      .set(auth(tokenB))
      .send({ scope: 'everyone' })
      .expect(200);
    const deleted = await request(app)
      .post(`/v1/messages/${deletedId}/forward`)
      .set(auth(tokenA))
      .send({ conversationIds: [chatAC] })
      .expect(400);
    expect(deleted.body.error.code).toBe('BAD_REQUEST');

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
      .post(`/v1/messages/${viewOnce.id}/forward`)
      .set(auth(tokenA))
      .send({ conversationIds: [chatAC] })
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
      .post(`/v1/messages/${encrypted.id}/forward`)
      .set(auth(tokenA))
      .send({ conversationIds: [chatAC] })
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
      .post(`/v1/messages/${system.id}/forward`)
      .set(auth(tokenA))
      .send({ conversationIds: [chatAC] })
      .expect(400);
    expect(systemResponse.body.error.code).toBe('BAD_REQUEST');

    const sourceId = await sendFromB('valid target source');
    const blank = await request(app)
      .post(`/v1/messages/${sourceId}/forward`)
      .set(auth(tokenA))
      .send({ conversationIds: [] })
      .expect(400);
    expect(blank.body.error.code).toBe('VALIDATION_ERROR');

    const duplicate = await request(app)
      .post(`/v1/messages/${sourceId}/forward`)
      .set(auth(tokenA))
      .send({ conversationIds: [chatAC, chatAC] })
      .expect(400);
    expect(duplicate.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('refuses an outsider source, a non-member target and a blocked target', async () => {
    const sourceId = await sendFromB('source in AB');

    const outsider = await request(app)
      .post(`/v1/messages/${sourceId}/forward`)
      .set(auth(tokenC))
      .send({ conversationIds: [chatAC] })
      .expect(404);
    expect(outsider.body.error.code).toBe('NOT_FOUND');

    const nonMember = await request(app)
      .post(`/v1/messages/${sourceId}/forward`)
      .set(auth(tokenA))
      .send({ conversationIds: [chatBC] })
      .expect(403);
    expect(nonMember.body.error.code).toBe('FORBIDDEN');

    await request(app)
      .post('/v1/contacts/blocks')
      .set(auth(tokenA))
      .send({ userId: idC })
      .expect(201);
    const blocked = await request(app)
      .post(`/v1/messages/${sourceId}/forward`)
      .set(auth(tokenA))
      .send({ conversationIds: [chatAC] })
      .expect(403);
    expect(blocked.body.error.code).toBe('FORBIDDEN');
    await request(app).delete(`/v1/contacts/blocks/${idC}`).set(auth(tokenA)).expect(200);
  });

  it('acknowledges message:forward on the socket and broadcasts message:new to the target room', async () => {
    const sourceId = await sendFromB('socket forward source');
    const socketA = await connect(tokenA, chatAB);
    const socketB = await connect(tokenB, groupId);

    const received = nextEvent<MessageDTO>(socketB, 'message:new');
    const ack = await forwardAck(socketA, sourceId, [groupId]);

    expect(ack.ok).toBe(true);
    expect(ack.messages).toHaveLength(1);
    expect(ack.messages![0]).toMatchObject({
      conversationId: groupId,
      body: 'socket forward source',
      forwarded: true,
    });

    const update = await received;
    expect(update).toEqual(ack.messages![0]);

    const refused = await forwardAck(socketA, sourceId, []);
    expect(refused.ok).toBe(false);
    expect(refused.error).toBe('Invalid forward');
  });
});
