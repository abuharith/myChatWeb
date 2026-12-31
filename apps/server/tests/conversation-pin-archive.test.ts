import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io-client';
import type { ConversationDTO, MessageDTO } from '@voidlink/shared';

// Pinned and archived chats (WP-F F2) over the real app, database and sockets:
// per-account state, the 5-pin cap, the archived list, new-message unarchive
// (except while muted), starting a direct chat again and forward.
const { default: request } = await import('supertest');
const { createServer } = await import('node:http');
const { io: ioClient } = await import('socket.io-client');
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');
const { createSocketServers } = await import('../src/sockets');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

type Person = { token: string; id: string; username: string };

let A: Person;
let others: Person[] = [];
let chats: string[] = [];
let httpServer: HttpServer;
let port = 0;
const sockets: Socket[] = [];

function nextEvent<T>(socket: Socket, event: string, ms = 2_000): Promise<T | null> {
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
  await new Promise((resolve) => setTimeout(resolve, 100));
  return socket;
}

async function person(label: string): Promise<Person> {
  const username = `pina_${label}_${suffix}`;
  const response = await request(app)
    .post('/v1/auth/register')
    .send({
      username,
      displayName: `Pin ${label}`,
      email: `${username}@voidlink.test`,
      password: 'voidlink-test-pass',
    })
    .expect(201);
  return { token: response.body.data.accessToken as string, id: response.body.data.user.id as string, username };
}

function pin(token: string, conversationId: string, pinned: boolean) {
  return request(app)
    .post(`/v1/conversations/${conversationId}/pin`)
    .set(auth(token))
    .send({ pinned });
}

function archive(token: string, conversationId: string, archived: boolean) {
  return request(app)
    .post(`/v1/conversations/${conversationId}/archive`)
    .set(auth(token))
    .send({ archived });
}

async function list(token: string, archived = false): Promise<ConversationDTO[]> {
  const response = await request(app)
    .get(`/v1/conversations${archived ? '?archived=1' : ''}`)
    .set(auth(token))
    .expect(200);
  return response.body.data.conversations as ConversationDTO[];
}

async function send(token: string, conversationId: string, body: string): Promise<MessageDTO> {
  const response = await request(app)
    .post(`/v1/conversations/${conversationId}/messages`)
    .set(auth(token))
    .send({ clientId: crypto.randomUUID(), type: 'TEXT', body })
    .expect(201);
  return response.body.data.message as MessageDTO;
}

describe('pinned and archived chats', () => {
  beforeAll(async () => {
    // Seven accounts: A plus one partner for each of six direct chats.
    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((label) => `pina_${label}_${suffix}`);
    await prisma.user.deleteMany({ where: { username: { in: names } } });

    A = await person('a');
    for (const label of ['b', 'c', 'd', 'e', 'f', 'g']) {
      others.push(await person(label));
    }
    for (const other of others) {
      const response = await request(app)
        .post('/v1/conversations')
        .set(auth(A.token))
        .send({ type: 'DIRECT', participantId: other.id })
        .expect(201);
      chats.push(response.body.data.conversation.id as string);
    }

    httpServer = createServer(app);
    createSocketServers(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    port = (httpServer.address() as AddressInfo).port;
  }, 60_000);

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    const ids = [A.id, ...others.map((person) => person.id)];
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.conversation.deleteMany({ where: { id: { in: chats } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it('caps each account at five pinned chats and frees a slot on unpin or archive', async () => {
    for (let index = 0; index < 5; index += 1) {
      const pinned = await pin(A.token, chats[index]!, true).expect(200);
      expect(pinned.body.data.conversation).toMatchObject({ pinned: true, archived: false });
    }

    const refused = await pin(A.token, chats[5]!, true).expect(400);
    expect(refused.body.error.message).toBe('You can pin up to 5 chats. Unpin one first.');

    // Unpinning one frees a slot for the sixth chat.
    const unpinned = await pin(A.token, chats[0]!, false).expect(200);
    expect(unpinned.body.data.conversation.pinned).toBe(false);
    await pin(A.token, chats[5]!, true).expect(200);

    // Archiving clears the pin and frees its slot; a pinned archived chat is refused.
    const archived = await archive(A.token, chats[1]!, true).expect(200);
    expect(archived.body.data.conversation).toMatchObject({ archived: true, pinned: false });
    const archivedPin = await pin(A.token, chats[1]!, true).expect(400);
    expect(archivedPin.body.error.message).toBe('Unarchive this chat before you pin it');
    await pin(A.token, chats[0]!, true).expect(200);

    // Another account has its own five slots, and an outsider gets 403.
    await pin(others[0]!.token, chats[0]!, true).expect(200);
    await pin(others[0]!.token, chats[1]!, true).expect(403);
    await archive(others[0]!.token, chats[1]!, true).expect(403);

    // Malformed bodies are refused before anything changes.
    await request(app)
      .post(`/v1/conversations/${chats[0]}/pin`)
      .set(auth(A.token))
      .send({ pinned: 'yes' })
      .expect(400);
    await request(app)
      .post(`/v1/conversations/${chats[0]}/archive`)
      .set(auth(A.token))
      .send({})
      .expect(400);

    // Reset for the tests that follow. B is only a member of chats[0].
    for (const id of chats) {
      await pin(A.token, id, false).expect(200);
      await archive(A.token, id, false).expect(200);
    }
    await pin(others[0]!.token, chats[0]!, false).expect(200);
  });

  it('serializes simultaneous pins per account so six parallel pins keep the cap', async () => {
    // All six chats start unpinned after the previous test.
    const results = await Promise.all(chats.map((id) => pin(A.token, id, true)));
    expect(results.map((response) => response.status).sort()).toEqual([200, 200, 200, 200, 200, 400]);
    const pinned = await list(A.token);
    expect(pinned.filter((row) => row.pinned)).toHaveLength(5);
    for (const id of chats) {
      await pin(A.token, id, false).expect(200);
    }
  });

  it('pins a chat for one account only, shows it first and emits conversation:update', async () => {
    await send(A.token, chats[0]!, 'older');
    await new Promise((resolve) => setTimeout(resolve, 25));
    await send(A.token, chats[1]!, 'newer');

    const socketA = await connect(A.token);
    const update = nextEvent<ConversationDTO>(socketA, 'conversation:update');
    const response = await pin(A.token, chats[0]!, true).expect(200);
    expect(response.body.data.conversation).toMatchObject({ id: chats[0], pinned: true });
    expect(await update).toMatchObject({ id: chats[0], pinned: true });

    const mine = await list(A.token);
    expect(mine[0]?.id).toBe(chats[0]);
    expect(mine[0]?.pinned).toBe(true);
    expect(mine.find((row) => row.id === chats[1])?.pinned).toBe(false);

    // The other member still sees the chat as not pinned.
    const theirs = await list(others[0]!.token);
    expect(theirs.find((row) => row.id === chats[0])?.pinned).toBe(false);

    await pin(A.token, chats[0]!, false).expect(200);
    const after = await list(A.token);
    expect(after.find((row) => row.id === chats[0])?.pinned).toBe(false);
  });

  it('archives a chat for one account only and brings it back on unarchive or a new direct chat', async () => {
    await pin(A.token, chats[2]!, true).expect(200);
    const archived = await archive(A.token, chats[2]!, true).expect(200);
    expect(archived.body.data.conversation).toMatchObject({ archived: true, pinned: false });

    // Hidden from A's main list, listed for A in the archived view.
    expect((await list(A.token)).some((row) => row.id === chats[2])).toBe(false);
    const mineArchived = await list(A.token, true);
    expect(mineArchived.find((row) => row.id === chats[2])).toMatchObject({ archived: true });
    // The other member's list is untouched.
    const theirs = await list(others[2]!.token);
    expect(theirs.find((row) => row.id === chats[2])?.archived).toBe(false);

    // Archiving again is a no-op; unarchiving returns it, without its old pin.
    await archive(A.token, chats[2]!, true).expect(200);
    const restored = await archive(A.token, chats[2]!, false).expect(200);
    expect(restored.body.data.conversation).toMatchObject({ archived: false, pinned: false });
    expect((await list(A.token)).find((row) => row.id === chats[2])?.archived).toBe(false);
    expect((await list(A.token, true)).some((row) => row.id === chats[2])).toBe(false);

    // Starting a direct chat with that person again brings it back from the archive.
    await archive(A.token, chats[2]!, true).expect(200);
    const reopened = await request(app)
      .post('/v1/conversations')
      .set(auth(A.token))
      .send({ type: 'DIRECT', participantId: others[2]!.id })
      .expect(200);
    expect(reopened.body.data.conversation).toMatchObject({ id: chats[2], archived: false });
    expect((await list(A.token)).some((row) => row.id === chats[2])).toBe(true);
  });

  it('un-archives a chat for the sender and for a non-muted recipient when a message arrives', async () => {
    await archive(A.token, chats[3]!, true).expect(200);
    const recipient = others[3]!;
    // The recipient archived it too in this scenario: A archived it, then we
    // archive it for the recipient as well by acting as them.
    await archive(recipient.token, chats[3]!, true).expect(200);

    const socket = await connect(recipient.token);
    const update = nextEvent<ConversationDTO>(socket, 'conversation:update');
    expect((await list(recipient.token)).some((row) => row.id === chats[3])).toBe(false);

    await send(A.token, chats[3]!, 'back in the main list');

    expect(await update).toMatchObject({ id: chats[3], archived: false });
    expect((await list(recipient.token)).find((row) => row.id === chats[3])?.archived).toBe(false);
    // The sender archived it as well, so the same message brings it back for A.
    expect((await list(A.token)).find((row) => row.id === chats[3])?.archived).toBe(false);
  });

  it('keeps a muted archived chat hidden on a new message until the mute ends', async () => {
    const recipient = others[4]!;
    await request(app)
      .patch(`/v1/conversations/${chats[4]}/mute`)
      .set(auth(recipient.token))
      .send({ duration: '1h' })
      .expect(200);
    await archive(recipient.token, chats[4]!, true).expect(200);

    await send(A.token, chats[4]!, 'stay hidden');
    expect((await list(recipient.token)).some((row) => row.id === chats[4])).toBe(false);
    const hidden = await list(recipient.token, true);
    expect(hidden.find((row) => row.id === chats[4])?.lastMessage?.body).toBe('stay hidden');

    // An expired mute counts as not muted, so the next message brings it back.
    await prisma.participant.update({
      where: { conversationId_userId: { conversationId: chats[4]!, userId: recipient.id } },
      data: { mutedUntil: new Date(Date.now() - 1_000) },
    });
    await send(A.token, chats[4]!, 'come back now');
    expect((await list(recipient.token)).find((row) => row.id === chats[4])?.archived).toBe(false);
    expect((await list(recipient.token, true)).some((row) => row.id === chats[4])).toBe(false);
  });

  it('un-archives a forwarded-to chat for the sender', async () => {
    await archive(A.token, chats[5]!, true).expect(200);
    const source = await send(A.token, chats[0]!, 'forward me');
    await request(app)
      .post(`/v1/messages/${source.id}/forward`)
      .set(auth(A.token))
      .send({ conversationIds: [chats[5]] })
      .expect(200);
    expect((await list(A.token)).find((row) => row.id === chats[5])?.archived).toBe(false);
  });
});
