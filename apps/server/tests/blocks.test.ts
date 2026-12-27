import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io-client';
import type {
  ConversationDTO,
  MessageDTO,
  MessageSearchPage,
  TypingUpdate,
} from '@voidlink/shared';

// Blocks over the real app, database and sockets: direct messages and calls,
// group creation and invite links, and a blocked sender's group messages that
// the blocker sees collapsed until they tap to reveal them.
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

async function person(label: string) {
  const username = `blk_${label}_${suffix}`;
  const displayName = `Block ${label.toUpperCase()}`;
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
  } satisfies Person;
}

let A: Person; // group owner, never blocks anyone
let B: Person; // the blocker
let C: Person; // blocked by B
let D: Person; // outsider

const people: Person[] = [];
let groupId = '';
let directId = '';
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

async function block(token: string, userId: string): Promise<void> {
  await request(app)
    .post('/v1/contacts/blocks')
    .set(auth(token))
    .send({ userId })
    .expect(201);
}

async function unblock(token: string, userId: string): Promise<void> {
  await request(app).delete(`/v1/contacts/blocks/${userId}`).set(auth(token)).expect(200);
}

async function sendMessage(token: string, conversationId: string, status = 201) {
  return request(app)
    .post(`/v1/conversations/${conversationId}/messages`)
    .set(auth(token))
    .send({
      clientId: crypto.randomUUID(),
      type: 'TEXT',
      body: 'A word',
    })
    .expect(status);
}

async function groupMessages(token: string): Promise<MessageDTO[]> {
  const page = await request(app)
    .get(`/v1/conversations/${groupId}/messages?limit=60`)
    .set(auth(token))
    .expect(200);
  return page.body.data.messages as MessageDTO[];
}

async function conversations(token: string): Promise<ConversationDTO[]> {
  const response = await request(app).get('/v1/conversations').set(auth(token)).expect(200);
  return response.body.data.conversations as ConversationDTO[];
}

describe('blocks apply everywhere', () => {
  beforeAll(async () => {
    A = await person('a');
    B = await person('b');
    C = await person('c');
    D = await person('d');
    people.push(A, B, C, D);

    const group = await request(app)
      .post('/v1/conversations')
      .set(auth(A.token))
      .send({ type: 'GROUP', title: 'Shared Room', memberIds: [B.id, C.id] })
      .expect(201);
    groupId = group.body.data.conversation.id as string;

    const direct = await request(app)
      .post('/v1/conversations')
      .set(auth(B.token))
      .send({ type: 'DIRECT', participantId: C.id })
      .expect(201);
    directId = direct.body.data.conversation.id as string;

    httpServer = createServer(app);
    createSocketServers(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    port = (httpServer.address() as AddressInfo).port;
  }, 60_000);

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    const ids = people.map((p) => p.id);
    await prisma.conversation.deleteMany({ where: { id: { in: [groupId, directId] } } });
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it('refuses direct messages, new direct chats, direct calls and new groups in both directions', async () => {
    await block(B.token, C.id);
    try {
      // Neither side can send in the existing direct chat.
      expect((await sendMessage(C.token, directId, 403)).body.error.code).toBe('FORBIDDEN');
      await sendMessage(B.token, directId, 403);

      // Neither side can open a new direct chat.
      await request(app)
        .post('/v1/conversations')
        .set(auth(C.token))
        .send({ type: 'DIRECT', participantId: B.id })
        .expect(403);
      await request(app)
        .post('/v1/conversations')
        .set(auth(B.token))
        .send({ type: 'DIRECT', participantId: C.id })
        .expect(403);

      // Neither side can call the other.
      await request(app)
        .post('/v1/calls')
        .set(auth(C.token))
        .send({ conversationId: directId, kind: 'AUDIO' })
        .expect(403);
      await request(app)
        .post('/v1/calls')
        .set(auth(B.token))
        .send({ conversationId: directId, kind: 'AUDIO' })
        .expect(403);

      // A new group cannot pull in a blocked account, from either side.
      await request(app)
        .post('/v1/conversations')
        .set(auth(C.token))
        .send({ type: 'GROUP', title: 'Nope', memberIds: [B.id, A.id] })
        .expect(403);
      await request(app)
        .post('/v1/conversations')
        .set(auth(B.token))
        .send({ type: 'GROUP', title: 'Nope', memberIds: [C.id, A.id] })
        .expect(403);
    } finally {
      await unblock(B.token, C.id);
    }
  });

  it('marks an invite link as blocked for a blocked pair and refuses the join', async () => {
    await block(B.token, D.id);
    try {
      const created = await request(app)
        .post(`/v1/conversations/${groupId}/invites`)
        .set(auth(A.token))
        .send({})
        .expect(201);
      const code = created.body.data.invite.code as string;

      const preview = await request(app)
        .get(`/v1/invites/${code}`)
        .set(auth(D.token))
        .expect(200);
      expect(preview.body.data.preview.state).toBe('BLOCKED');

      await request(app)
        .post(`/v1/invites/${code}/join`)
        .set(auth(D.token))
        .send({})
        .expect(403);
    } finally {
      await unblock(B.token, D.id);
    }
  });

  it('collapses a blocked sender group message, hides it in lists and reveals it on tap', async () => {
    await block(B.token, C.id);
    try {
      // Clear the badges so the unread count of C's next message is measurable.
      await request(app)
        .post(`/v1/conversations/${groupId}/read`)
        .set(auth(A.token))
        .send({})
        .expect(200);
      await request(app)
        .post(`/v1/conversations/${groupId}/read`)
        .set(auth(B.token))
        .send({})
        .expect(200);

      const word = `quokka${suffix}`;
      const sent = await request(app)
        .post(`/v1/conversations/${groupId}/messages`)
        .set(auth(C.token))
        .send({ clientId: crypto.randomUUID(), type: 'TEXT', body: `${word} hidden text` })
        .expect(201);
      const messageId = sent.body.data.message.id as string;

      // The blocker gets only the collapsed row; the other member and the
      // sender get the full message.
      const forB = (await groupMessages(B.token)).find((row) => row.id === messageId);
      expect(forB).toMatchObject({
        senderBlocked: true,
        body: null,
        sender: null,
        attachments: [],
        call: null,
        reactions: [],
      });
      const forA = (await groupMessages(A.token)).find((row) => row.id === messageId);
      expect(forA).toMatchObject({ senderBlocked: false, body: `${word} hidden text` });
      expect(forA?.sender?.id).toBe(C.id);
      const forC = (await groupMessages(C.token)).find((row) => row.id === messageId);
      expect(forC?.body).toBe(`${word} hidden text`);

      // The blocked account is missing from the blocker's group roster, but
      // stays in everyone else's.
      const conversationB = await request(app)
        .get(`/v1/conversations/${groupId}`)
        .set(auth(B.token))
        .expect(200);
      const rosterB = (conversationB.body.data.conversation as ConversationDTO).participants.map(
        (row) => row.id,
      );
      expect(rosterB).not.toContain(C.id);
      expect(rosterB).toContain(A.id);
      const conversationA = await request(app)
        .get(`/v1/conversations/${groupId}`)
        .set(auth(A.token))
        .expect(200);
      expect(
        (conversationA.body.data.conversation as ConversationDTO).participants.map(
          (row) => row.id,
        ),
      ).toContain(C.id);

      // The chat list hides the blocked sender and their preview text; the
      // blocked message does not raise the blocker's unread badge.
      const groupForB = (await conversations(B.token)).find((row) => row.id === groupId);
      expect(groupForB?.unreadCount).toBe(0);
      expect(groupForB?.lastMessage).toMatchObject({ body: null, blockedSender: true });
      expect(groupForB?.participants.map((row) => row.id)).not.toContain(C.id);
      const groupForA = (await conversations(A.token)).find((row) => row.id === groupId);
      expect(groupForA?.unreadCount).toBe(1);
      expect(groupForA?.lastMessage?.body).toBe(`${word} hidden text`);

      // Search hides the blocked sender's message from the blocker only.
      const searchB = await request(app)
        .get(`/v1/messages/search?q=${word}`)
        .set(auth(B.token))
        .expect(200);
      expect((searchB.body.data as MessageSearchPage).hits).toEqual([]);
      const searchA = await request(app)
        .get(`/v1/messages/search?q=${word}`)
        .set(auth(A.token))
        .expect(200);
      expect(
        (searchA.body.data as MessageSearchPage).hits.some(
          (hit) => hit.message.id === messageId,
        ),
      ).toBe(true);

      // A pin on the blocked sender's message stays out of the blocker's tray.
      await request(app)
        .post(`/v1/messages/${messageId}/pin`)
        .set(auth(A.token))
        .send({ pinned: true })
        .expect(200);
      const pinnedB = await request(app)
        .get(`/v1/conversations/${groupId}/pinned`)
        .set(auth(B.token))
        .expect(200);
      expect((pinnedB.body.data.messages as MessageDTO[]).map((row) => row.id)).not.toContain(
        messageId,
      );
      const pinnedA = await request(app)
        .get(`/v1/conversations/${groupId}/pinned`)
        .set(auth(A.token))
        .expect(200);
      expect((pinnedA.body.data.messages as MessageDTO[]).map((row) => row.id)).toContain(
        messageId,
      );
      await request(app)
        .post(`/v1/messages/${messageId}/pin`)
        .set(auth(A.token))
        .send({ pinned: false })
        .expect(200);

      // Tapping "show" fetches the full message for the blocker; an outsider
      // still gets 404.
      const revealed = await request(app)
        .get(`/v1/messages/${messageId}/reveal`)
        .set(auth(B.token))
        .expect(200);
      expect(revealed.body.data.message).toMatchObject({
        id: messageId,
        body: `${word} hidden text`,
        senderBlocked: false,
      });
      expect(revealed.body.data.message.sender.id).toBe(C.id);
      await request(app)
        .get(`/v1/messages/${messageId}/reveal`)
        .set(auth(D.token))
        .expect(404);

      // Live events are tailored per viewer: the blocker gets the collapsed
      // copy and the other member gets the full one.
      const socketA = await connect(A.token, groupId);
      const socketB = await connect(B.token, groupId);
      const socketC = await connect(C.token, groupId);
      const liveForA = nextEvent<MessageDTO>(socketA, 'message:new');
      const liveForB = nextEvent<MessageDTO>(socketB, 'message:new');
      await request(app)
        .post(`/v1/conversations/${groupId}/messages`)
        .set(auth(C.token))
        .send({ clientId: crypto.randomUUID(), type: 'TEXT', body: 'live from C' })
        .expect(201);
      expect(await liveForB).toMatchObject({
        senderBlocked: true,
        body: null,
        sender: null,
      });
      const fullLive = await liveForA;
      expect(fullLive).toMatchObject({ senderBlocked: false, body: 'live from C' });
      expect(fullLive?.sender?.id).toBe(C.id);

      // Typing from the blocked sender reaches the other member, not the blocker.
      const typingForA = nextEvent<TypingUpdate>(socketA, 'typing');
      const typingForB = nextEvent<TypingUpdate>(socketB, 'typing', 500);
      socketC.emit('typing:start', { conversationId: groupId });
      expect(await typingForA).toMatchObject({ userId: C.id, displayName: C.displayName });
      expect(await typingForB).toBeNull();

      // Unblocking restores the roster, the message and the preview.
      await unblock(B.token, C.id);
      const afterUnblock = (await groupMessages(B.token)).find((row) => row.id === messageId);
      expect(afterUnblock).toMatchObject({
        senderBlocked: false,
        body: `${word} hidden text`,
      });
      const restoredConversation = await request(app)
        .get(`/v1/conversations/${groupId}`)
        .set(auth(B.token))
        .expect(200);
      expect(
        (restoredConversation.body.data.conversation as ConversationDTO).participants.map(
          (row) => row.id,
        ),
      ).toContain(C.id);
    } finally {
      await unblock(B.token, C.id);
    }
  });

  it('keeps blocked users out of group call invitations and closed direct answers', async () => {
    await block(B.token, C.id);
    try {
      // A group call started by the blocked account does not invite the blocker.
      const startedByC = await request(app)
        .post('/v1/calls')
        .set(auth(C.token))
        .send({ conversationId: groupId, kind: 'AUDIO' })
        .expect(201);
      const callByC = startedByC.body.data.call;
      expect(callByC.participants.map((row: { userId: string }) => row.userId)).not.toContain(
        B.id,
      );
      expect(callByC.participants.map((row: { userId: string }) => row.userId)).toContain(A.id);
      await request(app).get(`/v1/calls/${callByC.id}`).set(auth(B.token)).expect(404);
      await request(app).get(`/v1/calls/${callByC.id}`).set(auth(A.token)).expect(200);
      await request(app)
        .post(`/v1/calls/${callByC.id}/end`)
        .set(auth(C.token))
        .expect(200);

      // A group call started by the blocker does not invite the blocked account.
      const startedByB = await request(app)
        .post('/v1/calls')
        .set(auth(B.token))
        .send({ conversationId: groupId, kind: 'AUDIO' })
        .expect(201);
      const callByB = startedByB.body.data.call;
      expect(callByB.participants.map((row: { userId: string }) => row.userId)).not.toContain(
        C.id,
      );
      expect(callByB.participants.map((row: { userId: string }) => row.userId)).toContain(A.id);
      await request(app).get(`/v1/calls/${callByB.id}`).set(auth(C.token)).expect(404);
      await request(app)
        .post(`/v1/calls/${callByB.id}/end`)
        .set(auth(B.token))
        .expect(200);

      // A direct call that is already ringing cannot be answered once a block
      // is set; it closes as declined.
      await unblock(B.token, C.id);
      const ringing = await request(app)
        .post('/v1/calls')
        .set(auth(C.token))
        .send({ conversationId: directId, kind: 'AUDIO' })
        .expect(201);
      const callId = ringing.body.data.call.id as string;
      await block(B.token, C.id);
      const { accept } = await import('../src/services/call.service');
      await expect(accept(B.id, callId)).rejects.toThrow('You cannot answer this call');
      const closed = await request(app).get(`/v1/calls/${callId}`).set(auth(C.token)).expect(200);
      expect(closed.body.data.call.status).toBe('DECLINED');
    } finally {
      await unblock(B.token, C.id);
    }
  });
});
