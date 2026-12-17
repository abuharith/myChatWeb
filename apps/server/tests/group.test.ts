import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io-client';
import type {
  ConversationDTO,
  InviteDTO,
  InvitePreviewDTO,
  MessageDTO,
} from '@voidlink/shared';

// Group admin over the real app, database and sockets: roles, membership,
// blocked pairs, ownership transfer, invite links, mute and system notes.
const { default: request } = await import('supertest');
const { createServer } = await import('node:http');
const { io: ioClient } = await import('socket.io-client');
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');
const { createSocketServers } = await import('../src/sockets');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const headers = (token: string) => auth(token);

type Person = { token: string; id: string; username: string; displayName: string };

async function person(label: string) {
  const username = `grp_${label}_${suffix}`;
  const displayName = `Group ${label.toUpperCase()}`;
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

let A: Person; // owner
let B: Person; // admin
let C: Person; // member
let D: Person; // added / removed
let E: Person; // blocker
let F: Person; // blocked by owner
let G: Person; // invite joiner
let H: Person; // use-limit joiner

const people: Person[] = [];
const conversationIds: string[] = [];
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

async function createGroup(owner: Person, title: string, memberIds: string[]) {
  const response = await request(app)
    .post('/v1/conversations')
    .set(headers(owner.token))
    .send({ type: 'GROUP', title, memberIds })
    .expect(201);
  const id = response.body.data.conversation.id as string;
  conversationIds.push(id);
  return id;
}

async function setRoleDirect(conversationId: string, userId: string, role: 'OWNER' | 'ADMIN' | 'MEMBER') {
  await prisma.participant.update({
    where: { conversationId_userId: { conversationId, userId } },
    data: { role },
  });
}

async function systemBodies(conversationId: string, token: string): Promise<string[]> {
  const page = await request(app)
    .get(`/v1/conversations/${conversationId}/messages?limit=60`)
    .set(headers(token))
    .expect(200);
  return (page.body.data.messages as MessageDTO[])
    .filter((message) => message.type === 'SYSTEM')
    .map((message) => message.body ?? '');
}

describe('group admin', () => {
  beforeAll(async () => {
    A = await person('a');
    B = await person('b');
    C = await person('c');
    D = await person('d');
    E = await person('e');
    F = await person('f');
    G = await person('g');
    H = await person('h');
    people.push(A, B, C, D, E, F, G, H);

    groupId = await createGroup(A, 'Admin Crew', [B.id, C.id]);
    await setRoleDirect(groupId, B.id, 'ADMIN');

    const direct = await request(app)
      .post('/v1/conversations')
      .set(headers(A.token))
      .send({ type: 'DIRECT', participantId: C.id })
      .expect(201);
    directId = direct.body.data.conversation.id as string;
    conversationIds.push(directId);

    httpServer = createServer(app);
    createSocketServers(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    port = (httpServer.address() as AddressInfo).port;
  }, 60_000);

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    const ids = people.map((p) => p.id);
    await prisma.conversation.deleteMany({ where: { id: { in: conversationIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it('checks the caller role for info, membership, roles, invites and pinning', async () => {
    const patchInfo = (token: string) =>
      request(app)
        .patch(`/v1/conversations/${groupId}`)
        .set(headers(token))
        .send({ title: 'Renamed Crew' });

    // A plain member cannot change info, add or remove people, or make links.
    expect((await patchInfo(C.token)).status).toBe(403);
    expect(
      (
        await request(app)
          .post(`/v1/conversations/${groupId}/members`)
          .set(headers(C.token))
          .send({ userId: D.id })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .delete(`/v1/conversations/${groupId}/members/${B.id}`)
          .set(headers(C.token))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/v1/conversations/${groupId}/invites`)
          .set(headers(C.token))
          .send({})
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/v1/conversations/${groupId}/invites`)
          .set(headers(C.token))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/v1/conversations/${groupId}/members/${B.id}`)
          .set(headers(C.token))
          .send({ role: 'MEMBER' })
      ).status,
    ).toBe(403);

    // Outsiders get 404, not 403.
    expect((await patchInfo(D.token)).status).toBe(404);
    expect(
      (
        await request(app)
          .get(`/v1/conversations/${groupId}/invites`)
          .set(headers(D.token))
      ).status,
    ).toBe(404);

    // An admin can change info and create links, but not change roles.
    const renamed = await patchInfo(B.token).expect(200);
    expect(renamed.body.data.conversation.title).toBe('Renamed Crew');
    const invite = await request(app)
      .post(`/v1/conversations/${groupId}/invites`)
      .set(headers(B.token))
      .send({})
      .expect(201);
    expect(invite.body.data.invite.code).toBeTruthy();
    expect(
      (
        await request(app)
          .patch(`/v1/conversations/${groupId}/members/${C.id}`)
          .set(headers(B.token))
          .send({ role: 'ADMIN' })
      ).status,
    ).toBe(403);

    // Owner promotes and demotes; admin cannot remove another admin.
    const promoted = await request(app)
      .patch(`/v1/conversations/${groupId}/members/${C.id}`)
      .set(headers(A.token))
      .send({ role: 'ADMIN' })
      .expect(200);
    expect(
      (promoted.body.data.conversation.participants as ConversationDTO['participants']).find(
        (row) => row.id === C.id,
      )?.role,
    ).toBe('ADMIN');
    expect(
      (
        await request(app)
          .delete(`/v1/conversations/${groupId}/members/${C.id}`)
          .set(headers(B.token))
      ).status,
    ).toBe(403);
    const demoted = await request(app)
      .patch(`/v1/conversations/${groupId}/members/${C.id}`)
      .set(headers(A.token))
      .send({ role: 'MEMBER' })
      .expect(200);
    expect(
      (demoted.body.data.conversation.participants as ConversationDTO['participants']).find(
        (row) => row.id === C.id,
      )?.role,
    ).toBe('MEMBER');
    expect(
      (
        await request(app)
          .patch(`/v1/conversations/${groupId}/members/${A.id}`)
          .set(headers(A.token))
          .send({ role: 'MEMBER' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .patch(`/v1/conversations/${groupId}/members/${A.id}`)
          .set(headers(A.token))
          .send({ role: 'OWNER' })
      ).status,
    ).toBe(400);

    const notes = await systemBodies(groupId, A.token);
    expect(notes).toContain(`${B.displayName} renamed the group to "Renamed Crew"`);
    expect(notes).toContain(`${A.displayName} made ${C.displayName} an admin`);
    expect(notes).toContain(`${A.displayName} made ${C.displayName} a member`);
  });

  it('adds and removes members, respects blocks and posts system notes without unread badges', async () => {
    await request(app)
      .post(`/v1/conversations/${groupId}/read`)
      .set(headers(C.token))
      .send({})
      .expect(200);

    const added = await request(app)
      .post(`/v1/conversations/${groupId}/members`)
      .set(headers(B.token))
      .send({ userId: D.id })
      .expect(200);
    expect(
      (added.body.data.conversation.participants as ConversationDTO['participants']).some(
        (row) => row.id === D.id,
      ),
    ).toBe(true);

    const notes = await systemBodies(groupId, A.token);
    expect(notes).toContain(`${B.displayName} added ${D.displayName}`);
    const system = await prisma.message.findFirst({
      where: { conversationId: groupId, type: 'SYSTEM', body: `${B.displayName} added ${D.displayName}` },
    });
    expect(system?.senderId).toBeNull();

    // A system note gives the member no unread badge.
    const list = await request(app).get('/v1/conversations').set(headers(C.token)).expect(200);
    const group = (list.body.data.conversations as ConversationDTO[]).find(
      (row) => row.id === groupId,
    );
    expect(group?.unreadCount).toBe(0);

    // Duplicate add conflicts; a member cannot add.
    expect(
      (
        await request(app)
          .post(`/v1/conversations/${groupId}/members`)
          .set(headers(A.token))
          .send({ userId: D.id })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .post(`/v1/conversations/${groupId}/members`)
          .set(headers(C.token))
          .send({ userId: E.id })
      ).status,
    ).toBe(403);

    // Blocked pairs: the adder blocked the target, or the target blocked the adder.
    await request(app)
      .post('/v1/contacts/blocks')
      .set(headers(A.token))
      .send({ userId: F.id })
      .expect(201);
    expect(
      (
        await request(app)
          .post(`/v1/conversations/${groupId}/members`)
          .set(headers(A.token))
          .send({ userId: F.id })
      ).status,
    ).toBe(403);
    await request(app)
      .post('/v1/contacts/blocks')
      .set(headers(E.token))
      .send({ userId: A.id })
      .expect(201);
    expect(
      (
        await request(app)
          .post(`/v1/conversations/${groupId}/members`)
          .set(headers(A.token))
          .send({ userId: E.id })
      ).status,
    ).toBe(403);

    // An admin removes a member; the owner cannot be removed.
    const removed = await request(app)
      .delete(`/v1/conversations/${groupId}/members/${D.id}`)
      .set(headers(B.token))
      .expect(200);
    expect(
      (removed.body.data.conversation.participants as ConversationDTO['participants']).some(
        (row) => row.id === D.id,
      ),
    ).toBe(false);
    expect(
      (
        await request(app).get(`/v1/conversations/${groupId}`).set(headers(D.token))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .delete(`/v1/conversations/${groupId}/members/${A.id}`)
          .set(headers(B.token))
      ).status,
    ).toBe(403);
    const after = await systemBodies(groupId, A.token);
    expect(after).toContain(`${B.displayName} removed ${D.displayName}`);

    // Leaving members can be added again; the owner can unblock and add.
    await request(app)
      .delete(`/v1/contacts/blocks/${F.id}`)
      .set(headers(A.token))
      .expect(200);
    await request(app)
      .post(`/v1/conversations/${groupId}/members`)
      .set(headers(A.token))
      .send({ userId: F.id })
      .expect(200);
    await request(app)
      .post(`/v1/conversations/${groupId}/members`)
      .set(headers(A.token))
      .send({ userId: D.id })
      .expect(200);
  });

  it('transfers ownership on leave to the longest-standing admin, else the longest-standing member', async () => {
    const transfer = await createGroup(D, 'Admin Transfer', [E.id, F.id]);
    // Explicit join times make "longest-standing" deterministic; nested creates
    // can share one timestamp.
    await prisma.participant.update({
      where: { conversationId_userId: { conversationId: transfer, userId: E.id } },
      data: { joinedAt: new Date('2026-01-01T00:00:00.000Z'), role: 'ADMIN' },
    });
    await prisma.participant.update({
      where: { conversationId_userId: { conversationId: transfer, userId: F.id } },
      data: { joinedAt: new Date('2026-01-02T00:00:00.000Z'), role: 'ADMIN' },
    });
    await request(app)
      .post(`/v1/conversations/${transfer}/leave`)
      .set(headers(D.token))
      .send({})
      .expect(200);
    expect(
      (await request(app).get(`/v1/conversations/${transfer}`).set(headers(D.token))).status,
    ).toBe(403);
    const afterAdmin = await request(app)
      .get(`/v1/conversations/${transfer}`)
      .set(headers(E.token))
      .expect(200);
    expect(afterAdmin.body.data.conversation.myRole).toBe('OWNER');
    expect(
      (afterAdmin.body.data.conversation.participants as ConversationDTO['participants']).find(
        (row) => row.id === F.id,
      )?.role,
    ).toBe('ADMIN');
    const notes = await systemBodies(transfer, E.token);
    expect(notes).toContain(`${D.displayName} left the group`);
    expect(notes).toContain(`${E.displayName} is now the owner`);

    // No admin: the longest-standing member becomes owner.
    const plain = await createGroup(D, 'Plain Transfer', [E.id, F.id]);
    await prisma.participant.update({
      where: { conversationId_userId: { conversationId: plain, userId: E.id } },
      data: { joinedAt: new Date('2026-01-01T00:00:00.000Z') },
    });
    await prisma.participant.update({
      where: { conversationId_userId: { conversationId: plain, userId: F.id } },
      data: { joinedAt: new Date('2026-01-02T00:00:00.000Z') },
    });
    await request(app)
      .post(`/v1/conversations/${plain}/leave`)
      .set(headers(D.token))
      .send({})
      .expect(200);
    const afterMember = await request(app)
      .get(`/v1/conversations/${plain}`)
      .set(headers(E.token))
      .expect(200);
    expect(afterMember.body.data.conversation.myRole).toBe('OWNER');

    // The last member leaving closes the group.
    const solo = await createGroup(G, 'Solo Group', [H.id]);
    await request(app)
      .post(`/v1/conversations/${solo}/leave`)
      .set(headers(H.token))
      .send({})
      .expect(200);
    await request(app)
      .post(`/v1/conversations/${solo}/leave`)
      .set(headers(G.token))
      .send({})
      .expect(200);
    const closed = await prisma.conversation.findUnique({ where: { id: solo } });
    expect(closed?.deletedAt).not.toBeNull();
    expect(
      (await request(app).get(`/v1/conversations/${solo}`).set(headers(G.token))).status,
    ).toBe(404);
  });

  it('handles invite links: preview, join, expiry, use limit, revoke and blocked joiners', async () => {
    const created = await request(app)
      .post(`/v1/conversations/${groupId}/invites`)
      .set(headers(A.token))
      .send({ maxUses: 1, expiresInHours: 24 })
      .expect(201);
    const invite = created.body.data.invite as InviteDTO;
    expect(invite.active).toBe(true);
    expect(invite.maxUses).toBe(1);

    const listed = await request(app)
      .get(`/v1/conversations/${groupId}/invites`)
      .set(headers(A.token))
      .expect(200);
    expect((listed.body.data.invites as InviteDTO[]).map((row) => row.code)).toContain(
      invite.code,
    );

    const preview = await request(app)
      .get(`/v1/invites/${invite.code}`)
      .set(headers(G.token))
      .expect(200);
    expect((preview.body.data.preview as InvitePreviewDTO).state).toBe('VALID');
    expect(preview.body.data.preview.conversation.title).toBe('Renamed Crew');

    const joined = await request(app)
      .post(`/v1/invites/${invite.code}/join`)
      .set(headers(G.token))
      .send({})
      .expect(200);
    expect(joined.body.data.conversation.id).toBe(groupId);
    expect(joined.body.data.conversation.myRole).toBe('MEMBER');
    expect(joined.body.data.conversation.participants).toHaveLength(6);

    const used = await prisma.conversationInvite.findUnique({ where: { code: invite.code } });
    expect(used?.uses).toBe(1);
    expect(await systemBodies(groupId, A.token)).toContain(`${G.displayName} joined the group`);

    // Joining again as a member is a safe no-op.
    await request(app)
      .post(`/v1/invites/${invite.code}/join`)
      .set(headers(G.token))
      .send({})
      .expect(200);
    const stillOne = await prisma.conversationInvite.findUnique({ where: { code: invite.code } });
    expect(stillOne?.uses).toBe(1);

    // Used-up link: the next person sees FULL and is refused.
    const fullPreview = await request(app)
      .get(`/v1/invites/${invite.code}`)
      .set(headers(H.token))
      .expect(200);
    expect((fullPreview.body.data.preview as InvitePreviewDTO).state).toBe('FULL');
    const fullJoin = await request(app)
      .post(`/v1/invites/${invite.code}/join`)
      .set(headers(H.token))
      .send({})
      .expect(400);
    expect(fullJoin.body.error.code).toBe('BAD_REQUEST');

    // Expired link.
    const expiring = await request(app)
      .post(`/v1/conversations/${groupId}/invites`)
      .set(headers(A.token))
      .send({ expiresInHours: 1 })
      .expect(201);
    const expiredCode = expiring.body.data.invite.code as string;
    await prisma.conversationInvite.update({
      where: { code: expiredCode },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expiredPreview = await request(app)
      .get(`/v1/invites/${expiredCode}`)
      .set(headers(H.token))
      .expect(200);
    expect((expiredPreview.body.data.preview as InvitePreviewDTO).state).toBe('EXPIRED');
    await request(app)
      .post(`/v1/invites/${expiredCode}/join`)
      .set(headers(H.token))
      .send({})
      .expect(400);

    // Revoked link; a member cannot revoke, the owner can.
    const revocable = await request(app)
      .post(`/v1/conversations/${groupId}/invites`)
      .set(headers(A.token))
      .send({})
      .expect(201);
    const revokeCode = revocable.body.data.invite.code as string;
    expect(
      (
        await request(app)
          .delete(`/v1/conversations/invites/${revokeCode}`)
          .set(headers(C.token))
      ).status,
    ).toBe(403);
    const revoked = await request(app)
      .delete(`/v1/conversations/invites/${revokeCode}`)
      .set(headers(A.token))
      .expect(200);
    expect(revoked.body.data.invite.revokedAt).not.toBeNull();
    const revokedPreview = await request(app)
      .get(`/v1/invites/${revokeCode}`)
      .set(headers(H.token))
      .expect(200);
    expect((revokedPreview.body.data.preview as InvitePreviewDTO).state).toBe('REVOKED');
    await request(app)
      .post(`/v1/invites/${revokeCode}/join`)
      .set(headers(H.token))
      .send({})
      .expect(400);

    // Unknown code is 404.
    await request(app).get('/v1/invites/no-such-code').set(headers(H.token)).expect(404);

    // A blocked pair (E blocked A) is refused before the join consumes a use.
    const blockedInvite = await request(app)
      .post(`/v1/conversations/${groupId}/invites`)
      .set(headers(A.token))
      .send({})
      .expect(201);
    const blockedCode = blockedInvite.body.data.invite.code as string;
    const blockedPreview = await request(app)
      .get(`/v1/invites/${blockedCode}`)
      .set(headers(E.token))
      .expect(200);
    expect((blockedPreview.body.data.preview as InvitePreviewDTO).state).toBe('BLOCKED');
    await request(app)
      .post(`/v1/invites/${blockedCode}/join`)
      .set(headers(E.token))
      .send({})
      .expect(403);
    const untouched = await prisma.conversationInvite.findUnique({ where: { code: blockedCode } });
    expect(untouched?.uses).toBe(0);
  });

  it('mutes a group per member with a duration and clears it', async () => {
    const muted = await request(app)
      .patch(`/v1/conversations/${groupId}/mute`)
      .set(headers(C.token))
      .send({ duration: '1h' })
      .expect(200);
    const until = Date.parse(muted.body.data.conversation.mutedUntil);
    expect(until).toBeGreaterThan(Date.now() + 50 * 60 * 1000);
    expect(until).toBeLessThan(Date.now() + 70 * 60 * 1000);

    // Another member's copy is not muted.
    const other = await request(app)
      .get(`/v1/conversations/${groupId}`)
      .set(headers(A.token))
      .expect(200);
    expect(other.body.data.conversation.mutedUntil).toBeNull();

    const cleared = await request(app)
      .patch(`/v1/conversations/${groupId}/mute`)
      .set(headers(C.token))
      .send({ duration: null })
      .expect(200);
    expect(cleared.body.data.conversation.mutedUntil).toBeNull();

    await request(app)
      .patch(`/v1/conversations/${groupId}/mute`)
      .set(headers(C.token))
      .send({ duration: 'forever' })
      .expect(400);
  });

  it('lets only the owner and admins pin in a group, while direct chats stay open', async () => {
    const sent = await request(app)
      .post(`/v1/conversations/${groupId}/messages`)
      .set(headers(C.token))
      .send({ clientId: crypto.randomUUID(), type: 'TEXT', body: 'pin me' })
      .expect(201);
    const messageId = sent.body.data.message.id as string;

    const asMember = await request(app)
      .post(`/v1/messages/${messageId}/pin`)
      .set(headers(C.token))
      .send({ pinned: true })
      .expect(403);
    expect(asMember.body.error.code).toBe('FORBIDDEN');

    await request(app)
      .post(`/v1/messages/${messageId}/pin`)
      .set(headers(B.token))
      .send({ pinned: true })
      .expect(200);
    await request(app)
      .post(`/v1/messages/${messageId}/pin`)
      .set(headers(C.token))
      .send({ pinned: false })
      .expect(403);
    await request(app)
      .post(`/v1/messages/${messageId}/pin`)
      .set(headers(A.token))
      .send({ pinned: false })
      .expect(200);

    const directSent = await request(app)
      .post(`/v1/conversations/${directId}/messages`)
      .set(headers(C.token))
      .send({ clientId: crypto.randomUUID(), type: 'TEXT', body: 'direct pin' })
      .expect(201);
    await request(app)
      .post(`/v1/messages/${directSent.body.data.message.id}/pin`)
      .set(headers(C.token))
      .send({ pinned: true })
      .expect(200);
  });

  it('broadcasts conversation:update, conversation:removed and system message:new', async () => {
    const socketA = await connect(A.token, groupId);
    const socketC = await connect(C.token, groupId);
    const socketD = await connect(D.token, groupId);

    const systemEvent = nextEvent<MessageDTO>(socketC, 'message:new');
    const updateEvent = nextEvent<ConversationDTO>(socketC, 'conversation:update');
    await request(app)
      .patch(`/v1/conversations/${groupId}`)
      .set(headers(A.token))
      .send({ description: 'A place for admins' })
      .expect(200);

    const system = await systemEvent;
    expect(system?.type).toBe('SYSTEM');
    expect(system?.sender).toBeNull();
    expect(system?.body).toBe(`${A.displayName} changed the description`);
    const updated = await updateEvent;
    expect(updated?.description).toBe('A place for admins');
    expect(updated?.myRole).toBe('MEMBER');

    // Removing D tells D's tabs and updates the other members' rosters.
    const removedEvent = nextEvent<{ conversationId: string }>(socketD, 'conversation:removed');
    const rosterEvent = nextEvent<ConversationDTO>(socketC, 'conversation:update');
    await request(app)
      .delete(`/v1/conversations/${groupId}/members/${D.id}`)
      .set(headers(A.token))
      .expect(200);
    expect(await removedEvent).toEqual({ conversationId: groupId });
    const roster = await rosterEvent;
    expect(roster?.participants.some((row) => row.id === D.id)).toBe(false);

    // A fresh update reaches the owner's tab too.
    const ownerUpdate = nextEvent<ConversationDTO>(socketA, 'conversation:update');
    await request(app)
      .patch(`/v1/conversations/${groupId}/mute`)
      .set(headers(A.token))
      .send({ duration: '1d' })
      .expect(200);
    const muted = await ownerUpdate;
    expect(muted?.mutedUntil).not.toBeNull();
  });
});
