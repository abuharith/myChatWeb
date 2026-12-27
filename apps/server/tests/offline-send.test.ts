import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io-client';
import type { MessageDTO, SendAck } from '@voidlink/shared';

// Offline queue replays against the real app, database and sockets: one
// (conversationId, clientId) pair makes one row, one attachment use and one
// live broadcast, even when the same send is replayed.
const { default: request } = await import('supertest');
const { createServer } = await import('node:http');
const { io: ioClient } = await import('socket.io-client');
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');
const { createSocketServers } = await import('../src/sockets');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const account = (name: string) => ({
  username: `off_${name}_${suffix}`,
  displayName: `Offline ${name}`,
  email: `off_${name}_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
});

const owner = account('owner');
const peer = account('peer');
const allUsernames = [owner.username, peer.username];

let ownerToken = '';
let peerToken = '';
let ownerId = '';
let peerId = '';
let conversationId = '';
let httpServer: HttpServer;
let port = 0;
const sockets: Socket[] = [];
const uploadIds: string[] = [];
const attachmentIds: string[] = [];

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
  return socket;
}

function sendAck(socket: Socket, input: unknown): Promise<SendAck> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out waiting for message:send ack')), 5_000);
    socket.emit('message:send', input, (ack: SendAck) => {
      clearTimeout(timer);
      resolve(ack);
    });
  });
}

describe('offline send idempotency', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { username: { in: allUsernames } } });
    const a = await request(app).post('/v1/auth/register').send(owner).expect(201);
    const b = await request(app).post('/v1/auth/register').send(peer).expect(201);
    ownerToken = a.body.data.accessToken as string;
    peerToken = b.body.data.accessToken as string;
    ownerId = a.body.data.user.id as string;
    peerId = b.body.data.user.id as string;

    const conversation = await request(app)
      .post('/v1/conversations')
      .set(auth(ownerToken))
      .send({ type: 'DIRECT', participantId: peerId })
      .expect(201);
    conversationId = conversation.body.data.conversation.id as string;

    httpServer = createServer(app);
    createSocketServers(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    port = (httpServer.address() as AddressInfo).port;
  }, 60_000);

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await prisma.conversation.deleteMany({ where: { id: conversationId } });
    await prisma.attachment.deleteMany({ where: { id: { in: attachmentIds } } });
    await prisma.upload.deleteMany({ where: { id: { in: uploadIds } } });
    await prisma.user.deleteMany({ where: { username: { in: allUsernames } } });
    await prisma.$disconnect();
  });

  it('replays a text send as one message and refuses another account using the key', async () => {
    const clientId = crypto.randomUUID();
    const input = { clientId, type: 'TEXT', body: 'queued line' };
    const first = await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(ownerToken))
      .send(input)
      .expect(201);
    const replay = await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(ownerToken))
      .send(input)
      .expect(200);
    expect(replay.body.data.message.id).toBe(first.body.data.message.id);
    expect(await prisma.message.count({ where: { conversationId, clientId } })).toBe(1);

    // A different account cannot claim another sender's client id.
    const conflict = await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(peerToken))
      .send(input)
      .expect(409);
    expect(conflict.body.error.message).toBe('That client id is already in use');
  });

  it('replays a media send without reusing or dropping its attachment', async () => {
    const storageKey = `offline-test/${suffix}/photo.png`;
    const upload = await prisma.upload.create({
      data: {
        userId: ownerId,
        kind: 'IMAGE',
        storageKey,
        mimeType: 'image/png',
        sizeBytes: BigInt(128),
        status: 'READY',
      },
    });
    uploadIds.push(upload.id);
    const attachment = await prisma.attachment.create({
      data: {
        uploadId: upload.id,
        kind: 'IMAGE',
        storageKey,
        mimeType: 'image/png',
        sizeBytes: BigInt(128),
      },
    });
    attachmentIds.push(attachment.id);

    const clientId = crypto.randomUUID();
    const input = { clientId, body: 'queued photo', attachmentIds: [attachment.id] };
    const first = await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(ownerToken))
      .send(input)
      .expect(201);
    expect(first.body.data.message.attachments).toHaveLength(1);
    const replay = await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(ownerToken))
      .send(input)
      .expect(200);
    expect(replay.body.data.message.id).toBe(first.body.data.message.id);
    expect(await prisma.message.count({ where: { conversationId, clientId } })).toBe(1);
    const stored = await prisma.attachment.findUniqueOrThrow({ where: { id: attachment.id } });
    expect(stored.messageId).toBe(first.body.data.message.id as string);
  });

  it('broadcasts one message:new when a socket send is replayed', async () => {
    const sender = await connect(ownerToken);
    const receiver = await connect(peerToken);
    receiver.emit('conversation:join', { conversationId });
    await new Promise((resolve) => setTimeout(resolve, 100));

    const seen: MessageDTO[] = [];
    receiver.on('message:new', (message: MessageDTO) => {
      if (message.conversationId === conversationId) seen.push(message);
    });

    const input = {
      conversationId,
      clientId: crypto.randomUUID(),
      type: 'TEXT',
      body: 'socket replay',
    };
    const first = await sendAck(sender, input);
    const replay = await sendAck(sender, input);
    expect(first.ok).toBe(true);
    expect(replay.ok).toBe(true);
    expect(first.message?.id).toBe(replay.message?.id);
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(seen.filter((message) => message.id === first.message?.id)).toHaveLength(1);
    expect(await prisma.message.count({ where: { conversationId, clientId: input.clientId } })).toBe(
      1,
    );
  });
});
