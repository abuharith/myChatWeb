import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io-client';
import type {
  ConversationDTO,
  MessageDTO,
  MessageStarUpdate,
  StarredMessagesPage,
} from '@voidlink/shared';

// Starred messages and the private "Saved messages" chat (WP-F F3) over the
// real app, database and sockets: private stars, the starred list with chat
// names and jump ids, the saved chat created once per account, and privacy
// between accounts.
const { default: request } = await import('supertest');
const { createServer } = await import('node:http');
const { io: ioClient } = await import('socket.io-client');
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');
const { createSocketServers } = await import('../src/sockets');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

type Person = { token: string; id: string; username: string; displayName: string };

let A: Person;
let B: Person;
let C: Person;
let D: Person;
const chatIds: string[] = [];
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
  const username = `star_${label}_${suffix}`;
  const displayName = `Star ${label}`;
  const response = await request(app)
    .post('/v1/auth/register')
    .send({
      username,
      displayName,
      email: `${username}@voidlink.test`,
      password: 'voidlink-test-pass',
    })
    .expect(201);
  return {
    token: response.body.data.accessToken as string,
    id: response.body.data.user.id as string,
    username,
    displayName,
  };
}

async function direct(token: string, participantId: string): Promise<string> {
  const response = await request(app)
    .post('/v1/conversations')
    .set(auth(token))
    .send({ type: 'DIRECT', participantId });
  if (response.status !== 201 && response.status !== 200) {
    throw new Error(`direct chat failed with ${response.status}`);
  }
  const id = response.body.data.conversation.id as string;
  if (!chatIds.includes(id)) chatIds.push(id);
  return id;
}

async function send(token: string, conversationId: string, body: string): Promise<MessageDTO> {
  const response = await request(app)
    .post(`/v1/conversations/${conversationId}/messages`)
    .set(auth(token))
    .send({ clientId: crypto.randomUUID(), type: 'TEXT', body })
    .expect(201);
  return response.body.data.message as MessageDTO;
}

function star(token: string, messageId: string, starred: boolean) {
  return request(app)
    .post(`/v1/messages/${messageId}/star`)
    .set(auth(token))
    .send({ starred });
}

async function starred(token: string, query = ''): Promise<StarredMessagesPage> {
  const response = await request(app)
    .get(`/v1/messages/starred${query}`)
    .set(auth(token))
    .expect(200);
  return response.body.data as StarredMessagesPage;
}

async function messages(token: string, conversationId: string): Promise<MessageDTO[]> {
  const response = await request(app)
    .get(`/v1/conversations/${conversationId}/messages`)
    .set(auth(token))
    .expect(200);
  return response.body.data.messages as MessageDTO[];
}

async function conversations(token: string): Promise<ConversationDTO[]> {
  const response = await request(app)
    .get('/v1/conversations')
    .set(auth(token))
    .expect(200);
  return response.body.data.conversations as ConversationDTO[];
}

describe('starred messages and Saved messages', () => {
  beforeAll(async () => {
    const names = ['a', 'b', 'c', 'd'].map((label) => `star_${label}_${suffix}`);
    await prisma.user.deleteMany({ where: { username: { in: names } } });
    A = await person('a');
    B = await person('b');
    C = await person('c');
    D = await person('d');

    httpServer = createServer(app);
    createSocketServers(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    port = (httpServer.address() as AddressInfo).port;
  }, 60_000);

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    const ids = [A.id, B.id, C.id, D.id];
    const saved = await prisma.conversation.findMany({
      where: {
        type: 'DIRECT',
        participants: { some: { userId: { in: ids } }, every: { userId: { in: ids } } },
      },
      select: { id: true },
    });
    const all = [...new Set([...chatIds, ...saved.map((row) => row.id)])];
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.conversation.deleteMany({ where: { id: { in: all } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it('creates one private Saved messages chat per account, even on a double tap', async () => {
    const first = await request(app)
      .post('/v1/conversations/saved')
      .set(auth(A.token))
      .expect(201);
    const saved = first.body.data.conversation as ConversationDTO;
    expect(saved).toMatchObject({
      type: 'DIRECT',
      title: 'Saved messages',
      saved: true,
      peer: null,
      pinned: false,
      archived: false,
    });
    expect(saved.participants).toHaveLength(1);
    expect(saved.participants[0]?.id).toBe(A.id);
    chatIds.push(saved.id);

    // Opening it again returns the same chat without a second row.
    const second = await request(app)
      .post('/v1/conversations/saved')
      .set(auth(A.token))
      .expect(200);
    expect(second.body.data.conversation.id).toBe(saved.id);

    // A fresh account sending two opens at once still gets one chat.
    const [left, right] = await Promise.all([
      request(app).post('/v1/conversations/saved').set(auth(D.token)),
      request(app).post('/v1/conversations/saved').set(auth(D.token)),
    ]);
    expect([left.status, right.status].sort()).toEqual([200, 201]);
    expect(left.body.data.conversation.id).toBe(right.body.data.conversation.id);
    chatIds.push(left.body.data.conversation.id as string);

    // Nobody else sees the saved chat in their list.
    expect((await conversations(B.token)).some((row) => row.saved)).toBe(false);
    expect((await conversations(A.token)).find((row) => row.id === saved.id)?.saved).toBe(true);
  });

  it('sends notes and files to yourself, finds them in search and refuses a call', async () => {
    const saved = (await conversations(A.token)).find((row) => row.saved)!;
    const note = await send(A.token, saved.id, `savednote${suffix} a private note`);
    const thread = await messages(A.token, saved.id);
    expect(thread.some((row) => row.id === note.id && row.body?.includes('private note'))).toBe(true);
    expect((await conversations(A.token)).find((row) => row.id === saved.id)?.unreadCount).toBe(0);

    const search = await request(app)
      .get(`/v1/messages/search?q=savednote${suffix}`)
      .set(auth(A.token))
      .expect(200);
    expect(search.body.data.hits[0]?.message.conversationId).toBe(saved.id);

    const call = await request(app)
      .post('/v1/calls')
      .set(auth(A.token))
      .send({ conversationId: saved.id, kind: 'AUDIO' })
      .expect(400);
    expect(call.body.error.message).toBe('There is nobody else in this conversation to call');
  });

  it('stars a message privately, lists it with its chat name and supports paging', async () => {
    const chatAB = await direct(A.token, B.id);
    const chatAC = await direct(A.token, C.id);
    const saved = (await conversations(A.token)).find((row) => row.saved)!;
    const m1 = await send(A.token, chatAB, 'first star');
    const m2 = await send(A.token, chatAC, 'second star');
    const m3 = await send(A.token, saved.id, 'saved star');

    // A stars m1: A sees the star, B does not.
    const starredResponse = await star(A.token, m1.id, true).expect(200);
    expect(starredResponse.body.data.message.starred).toBe(true);
    expect((await messages(B.token, chatAB)).find((row) => row.id === m1.id)?.starred).toBe(false);

    // B can star the same message independently; A keeps a star when B unstars.
    await star(B.token, m1.id, true).expect(200);
    expect((await messages(B.token, chatAB)).find((row) => row.id === m1.id)?.starred).toBe(true);
    await star(B.token, m1.id, false).expect(200);
    expect((await messages(A.token, chatAB)).find((row) => row.id === m1.id)?.starred).toBe(true);

    // Star two more so the list has an order to page through.
    await star(A.token, m2.id, true).expect(200);
    await star(A.token, m3.id, true).expect(200);
    const all = await starred(A.token);
    expect(all.items.map((item) => item.message.id)).toEqual([m3.id, m2.id, m1.id]);
    expect(all.items.find((item) => item.message.id === m2.id)?.conversationName).toBe(C.displayName);
    expect(all.items.find((item) => item.message.id === m3.id)?.conversationName).toBe(
      'Saved messages',
    );
    expect(all.items.find((item) => item.message.id === m3.id)?.conversationType).toBe('DIRECT');
    expect(all.items[0]?.starredAt).toBeTruthy();

    const page1 = await starred(A.token, '?limit=1');
    expect(page1.items).toHaveLength(1);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();
    const page2 = await starred(A.token, `?limit=2&cursor=${page1.nextCursor}`);
    expect(page2.items.map((item) => item.message.id)).toEqual([m2.id, m1.id]);
    expect(page2.hasMore).toBe(false);
    expect(page2.nextCursor).toBeNull();

    // Unstar removes it from the list.
    const unstarred = await star(A.token, m2.id, false).expect(200);
    expect(unstarred.body.data.message.starred).toBe(false);
    expect((await starred(A.token)).items.some((item) => item.message.id === m2.id)).toBe(false);
  });

  it('refuses stars on tombstones and from outsiders, and hides deleted or hidden stars', async () => {
    const chatAB = await direct(A.token, B.id);
    const m = await send(A.token, chatAB, 'to be removed');
    await star(A.token, m.id, true).expect(200);

    // An outsider learns nothing: the same 404 as a missing id.
    await star(C.token, m.id, true).expect(404);
    // Malformed body.
    await request(app)
      .post(`/v1/messages/${m.id}/star`)
      .set(auth(A.token))
      .send({ starred: 'yes' })
      .expect(400);

    // Delete for me takes it out of my starred list, and restoring brings it back.
    await request(app)
      .delete(`/v1/messages/${m.id}`)
      .set(auth(A.token))
      .send({ scope: 'me' })
      .expect(200);
    expect((await starred(A.token)).items.some((item) => item.message.id === m.id)).toBe(false);
    await request(app).post(`/v1/messages/${m.id}/restore`).set(auth(A.token)).expect(200);
    expect((await starred(A.token)).items.some((item) => item.message.id === m.id)).toBe(true);

    // Delete for everyone leaves a tombstone that cannot be starred or listed.
    const doomed = await send(A.token, chatAB, 'doomed');
    await star(A.token, doomed.id, true).expect(200);
    await request(app)
      .delete(`/v1/messages/${doomed.id}`)
      .set(auth(A.token))
      .send({ scope: 'everyone' })
      .expect(200);
    const refused = await star(A.token, doomed.id, true).expect(400);
    expect(refused.body.error.message).toBe('Deleted messages cannot be starred');
    expect((await starred(A.token)).items.some((item) => item.message.id === doomed.id)).toBe(false);
  });

  it('tells only the account\'s own tabs about a star and never leaks it in room events', async () => {
    const chatAB = await direct(A.token, B.id);
    const m = await send(A.token, chatAB, 'private star event');

    const socketA = await connect(A.token);
    const socketB = await connect(B.token);
    const starUpdate = nextEvent<MessageStarUpdate>(socketA, 'message:starred');
    const leak = nextEvent<MessageStarUpdate>(socketB, 'message:starred', 250);
    await star(A.token, m.id, true).expect(200);
    expect(await starUpdate).toEqual({ messageId: m.id, conversationId: chatAB, starred: true });
    expect(await leak).toBeNull();

    // B stars the message, then pins it: the room update A receives carries no star.
    await star(B.token, m.id, true).expect(200);
    const roomUpdate = nextEvent<MessageDTO>(socketA, 'message:update');
    await request(app)
      .post(`/v1/messages/${m.id}/pin`)
      .set(auth(B.token))
      .send({ pinned: true })
      .expect(200);
    const update = await roomUpdate;
    expect(update?.id).toBe(m.id);
    expect(update?.pinned).toBe(true);
    expect(update?.starred).toBe(false);
  });
});
