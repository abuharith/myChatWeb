import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io-client';
import type {
  CallAck,
  CallDTO,
  CallIncomingEvent,
  CallParticipantUpdate,
  CallPresenceEvent,
  CallPresenceSnapshot,
  MessageDTO,
  RtcSignalEvent,
} from '@voidlink/shared';

// The grace window is a real timer; keep it observable without slowing the suite.
process.env.CALL_DISCONNECT_GRACE_SECONDS = '1';

const { default: request } = await import('supertest');
const { createServer } = await import('node:http');
const { io: ioClient } = await import('socket.io-client');
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');
const { createSocketServers } = await import('../src/sockets');
const { reapInterruptedCalls, sweepRingingCalls } = await import('../src/services/call.service');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const users = [
  { key: 'a', username: `sig_a_${suffix}`, displayName: 'Signal Ashka', email: `sig_a_${suffix}@voidlink.test` },
  { key: 'b', username: `sig_b_${suffix}`, displayName: 'Signal Rune', email: `sig_b_${suffix}@voidlink.test` },
  { key: 'c', username: `sig_c_${suffix}`, displayName: 'Signal Vex', email: `sig_c_${suffix}@voidlink.test` },
].map((user) => ({ ...user, password: 'voidlink-test-pass' }));

let tokenA = '';
let tokenB = '';
let tokenC = '';
let conversationId = '';
let httpServer: HttpServer;
let port = 0;
const sockets: Socket[] = [];

function once<T>(socket: Socket, event: string, timeoutMs = 5_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timed out waiting for ${event}`));
    }, timeoutMs);
    const handler = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, handler);
  });
}

function ack<T>(socket: Socket, event: string, payload: unknown, timeoutMs = 5_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event} ack`)), timeoutMs);
    socket.emit(event, payload, (result: T) => {
      clearTimeout(timer);
      resolve(result);
    });
  });
}

async function connect(token: string, namespace = 'signaling'): Promise<Socket> {
  const socket = ioClient(`http://127.0.0.1:${port}/${namespace}`, {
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits for a specific participant transition, ignoring earlier ones on the same socket. */
function waitForParticipant(
  socket: Socket,
  callId: string,
  state: string,
  timeoutMs = 5_000,
): Promise<CallParticipantUpdate> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('call:participant', handler);
      reject(new Error(`timed out waiting for participant ${state}`));
    }, timeoutMs);
    const handler = (update: CallParticipantUpdate) => {
      if (update.callId !== callId || update.participant.state !== state) return;
      clearTimeout(timer);
      socket.off('call:participant', handler);
      resolve(update);
    };
    socket.on('call:participant', handler);
  });
}

describe('/signaling namespace', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { username: { in: users.map((user) => user.username) } } });

    const registeredA = await request(app).post('/v1/auth/register').send(users[0]!).expect(201);
    const registeredB = await request(app).post('/v1/auth/register').send(users[1]!).expect(201);
    const registeredC = await request(app).post('/v1/auth/register').send(users[2]!).expect(201);
    tokenA = registeredA.body.data.accessToken;
    tokenB = registeredB.body.data.accessToken;
    tokenC = registeredC.body.data.accessToken;

    const direct = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenA))
      .send({ type: 'DIRECT', participantId: registeredB.body.data.user.id })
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
    await prisma.call.deleteMany({ where: { conversationId } });
    await prisma.conversation.deleteMany({ where: { id: conversationId } });
    await prisma.user.deleteMany({ where: { username: { in: users.map((user) => user.username) } } });
    await prisma.$disconnect();
  });

  it('rings, answers, relays media and SDP, then ends for both clients', async () => {
    const socketA = await connect(tokenA);
    const socketB = await connect(tokenB);

    const incoming = once<CallIncomingEvent>(socketB, 'call:incoming');
    const invited = await ack<CallAck>(socketA, 'call:invite', { conversationId, kind: 'VIDEO' });
    expect(invited.ok).toBe(true);
    const call = invited.call as CallDTO;
    expect(call).toMatchObject({ conversationId, status: 'RINGING', scope: 'DIRECT', kind: 'VIDEO' });

    const ring = await incoming;
    expect(ring).toMatchObject({
      callId: call.id,
      conversationId,
      kind: 'VIDEO',
      scope: 'DIRECT',
    });
    expect(ring.from.displayName).toBe('Signal Ashka');
    expect(Date.parse(ring.expiresAt)).toBeGreaterThan(Date.now());

    const joined = once<CallParticipantUpdate>(socketA, 'call:participant');
    const accepted = await ack<CallAck>(socketB, 'call:accept', { callId: call.id });
    expect(accepted.ok).toBe(true);
    expect(accepted.call).toMatchObject({ status: 'ACTIVE' });
    expect(accepted.call?.answeredAt).toBeTypeOf('string');

    const update = await joined;
    expect(update.callId).toBe(call.id);
    expect(update.participant).toMatchObject({ state: 'JOINED' });
    expect(update.participant.userId).toBe((await prisma.user.findUniqueOrThrow({
      where: { username: users[1]!.username },
      select: { id: true },
    })).id);

    const muted = once<CallParticipantUpdate>(socketA, 'call:participant');
    socketB.emit('call:media', { callId: call.id, muted: true, cameraOn: false, screenSharing: true });
    expect((await muted).participant).toMatchObject({
      isMuted: true,
      cameraOn: false,
      screenSharing: true,
    });

    const offer = once<RtcSignalEvent>(socketA, 'rtc:signal');
    socketB.emit('rtc:offer', { callId: call.id, toUserId: ring.from.id, sdp: 'v=0 offer' });
    expect(await offer).toEqual({
      callId: call.id,
      fromUserId: update.participant.userId,
      kind: 'offer',
      sdp: 'v=0 offer',
    });

    const answer = once<RtcSignalEvent>(socketB, 'rtc:signal');
    socketA.emit('rtc:answer', {
      callId: call.id,
      toUserId: update.participant.userId,
      sdp: 'v=0 answer',
    });
    expect(await answer).toMatchObject({ kind: 'answer', sdp: 'v=0 answer' });

    const ice = once<RtcSignalEvent>(socketB, 'rtc:signal');
    socketA.emit('rtc:ice', {
      callId: call.id,
      toUserId: update.participant.userId,
      candidate: { candidate: 'candidate:1 1 udp 1 127.0.0.1 5000 typ host' },
    });
    expect(await ice).toMatchObject({
      kind: 'ice',
      candidate: { candidate: 'candidate:1 1 udp 1 127.0.0.1 5000 typ host' },
    });

    // A bystander with a valid token is still outside this call.
    const socketC = await connect(tokenC);
    const rejected = await ack<CallAck>(socketC, 'call:accept', { callId: call.id });
    expect(rejected).toEqual({ ok: false, error: 'Call not found' });

    let leaked = 0;
    let outsiderUpdates = 0;
    socketA.on('rtc:signal', () => {
      leaked += 1;
    });
    socketC.on('call:participant', () => {
      outsiderUpdates += 1;
    });
    socketC.emit('rtc:offer', {
      callId: call.id,
      toUserId: update.participant.userId,
      sdp: 'v=0 intruder',
    });
    const unmuted = once<CallParticipantUpdate>(socketA, 'call:participant');
    socketB.emit('call:media', { callId: call.id, muted: false });
    expect((await unmuted).participant.isMuted).toBe(false);
    await sleep(300);
    expect(leaked).toBe(0);
    expect(outsiderUpdates).toBe(0);

    const ended = once<{ callId: string; reason: string; durationSeconds: number | null }>(
      socketB,
      'call:ended',
    );
    // A sync asked for before this end can still list the call; its sequence
    // is lower than this event's, so the client keeps the end.
    const presence = once<CallPresenceEvent>(socketB, 'call:presence');
    const endAck = await ack<CallAck>(socketA, 'call:end', { callId: call.id });
    expect(endAck.ok).toBe(true);
    expect(endAck.call).toMatchObject({ status: 'ENDED', endReason: 'HANGUP' });
    expect(endAck.call?.durationSeconds).toBeTypeOf('number');

    const hangup = await ended;
    expect(hangup).toMatchObject({ callId: call.id, reason: 'HANGUP' });
    expect(hangup.durationSeconds).toBeTypeOf('number');
    const endPresence = await presence;
    expect(endPresence).toMatchObject({ conversationId, call: null });
    expect(endPresence.seq).toBeGreaterThan(0);

    // The snapshot answering a sync is stamped with the clock read at its
    // start, so it never looks older than an event already announced.
    const snapshot = new Promise<CallPresenceSnapshot>((resolve) => {
      socketB.once('call:presence:snapshot', resolve);
      socketB.emit('call:presence:sync');
    });
    const answered = await snapshot;
    expect(answered.calls).toEqual([]);
    expect(answered.seqs[conversationId]).toBeGreaterThanOrEqual(endPresence.seq);
  }, 30_000);

  it('fans a decline out as a call:ended for the caller', async () => {
    const socketA = await connect(tokenA);
    const socketB = await connect(tokenB);

    const incoming = once<CallIncomingEvent>(socketB, 'call:incoming');
    const invited = await ack<CallAck>(socketA, 'call:invite', { conversationId, kind: 'AUDIO' });
    const call = invited.call as CallDTO;
    await incoming;

    const ended = once<{ callId: string; reason: string }>(socketA, 'call:ended');
    const declined = await ack<CallAck>(socketB, 'call:decline', { callId: call.id });
    expect(declined.ok).toBe(true);
    expect(declined.call).toMatchObject({ status: 'DECLINED', endReason: 'DECLINED' });
    expect(await ended).toMatchObject({ callId: call.id, reason: 'DECLINED' });
  }, 30_000);

  it('publishes call:ended when the ring window expires', async () => {
    const socketA = await connect(tokenA);
    const socketB = await connect(tokenB);

    const incoming = once<CallIncomingEvent>(socketB, 'call:incoming');
    const invited = await ack<CallAck>(socketA, 'call:invite', { conversationId, kind: 'AUDIO' });
    const call = invited.call as CallDTO;
    await incoming;

    const endedA = once<{ callId: string; reason: string }>(socketA, 'call:ended');
    const endedB = once<{ callId: string; reason: string }>(socketB, 'call:ended');

    // Backdate the ring so the sweep closes it without waiting for the interval.
    await prisma.call.update({
      where: { id: call.id },
      data: { ringExpiresAt: new Date(Date.now() - 1_000) },
    });

    const swept = await sweepRingingCalls();
    expect(swept.map((row) => row.id)).toContain(call.id);
    expect(await endedA).toMatchObject({ callId: call.id, reason: 'TIMEOUT' });
    expect(await endedB).toMatchObject({ callId: call.id, reason: 'TIMEOUT' });

    const row = await prisma.call.findUniqueOrThrow({ where: { id: call.id } });
    expect(row).toMatchObject({ status: 'MISSED', endReason: 'TIMEOUT' });
  }, 30_000);

  it('leaves a call alone while a participant is still connected', async () => {
    const socketA = await connect(tokenA);
    const invited = await ack<CallAck>(socketA, 'call:invite', { conversationId, kind: 'AUDIO' });
    const call = invited.call as CallDTO;

    // The adapter still reports this call's ringing participant: not an orphan.
    await reapInterruptedCalls();
    const ringing = await prisma.call.findUniqueOrThrow({ where: { id: call.id } });
    expect(ringing.status).toBe('RINGING');

    for (const socket of sockets) socket.disconnect();
    await sleep(300);

    const reaped = await reapInterruptedCalls();
    expect(reaped).toBeGreaterThanOrEqual(1);
    const orphaned = await prisma.call.findUniqueOrThrow({ where: { id: call.id } });
    expect(orphaned).toMatchObject({ status: 'MISSED', endReason: 'NETWORK' });
  }, 30_000);

  it('marks a dropped participant DISCONNECTED and ends the call after the grace window', async () => {
    const socketA = await connect(tokenA);
    const socketB = await connect(tokenB);

    const incoming = once<CallIncomingEvent>(socketB, 'call:incoming');
    const invited = await ack<CallAck>(socketA, 'call:invite', { conversationId, kind: 'AUDIO' });
    const call = invited.call as CallDTO;
    await incoming;
    const accepted = await ack<CallAck>(socketB, 'call:accept', { callId: call.id });
    expect(accepted.call).toMatchObject({ status: 'ACTIVE' });

    const dropped = waitForParticipant(socketA, call.id, 'DISCONNECTED');
    const ended = once<{ callId: string; reason: string; durationSeconds: number | null }>(
      socketA,
      'call:ended',
      8_000,
    );
    socketB.disconnect();

    expect((await dropped).participant.state).toBe('DISCONNECTED');
    expect(await ended).toMatchObject({ callId: call.id, reason: 'HANGUP' });

    const row = await prisma.call.findUniqueOrThrow({ where: { id: call.id } });
    expect(row.status).toBe('ENDED');
  }, 30_000);

  it('keeps the call alive when the participant reconnects inside the grace window', async () => {
    const socketA = await connect(tokenA);
    const socketB = await connect(tokenB);

    const incoming = once<CallIncomingEvent>(socketB, 'call:incoming');
    const invited = await ack<CallAck>(socketA, 'call:invite', { conversationId, kind: 'AUDIO' });
    const call = invited.call as CallDTO;
    await incoming;
    await ack<CallAck>(socketB, 'call:accept', { callId: call.id });

    let endedCount = 0;
    const countEnded = () => {
      endedCount += 1;
    };
    socketA.on('call:ended', countEnded);

    const dropped = waitForParticipant(socketA, call.id, 'DISCONNECTED');
    socketB.disconnect();
    expect((await dropped).participant.state).toBe('DISCONNECTED');

    const restored = waitForParticipant(socketA, call.id, 'JOINED');
    await connect(tokenB);
    expect((await restored).participant.state).toBe('JOINED');

    // Wait out the grace window: the timer must not fire for a restored seat.
    await sleep(1_800);
    expect(endedCount).toBe(0);
    const row = await prisma.call.findUniqueOrThrow({ where: { id: call.id } });
    expect(row.status).toBe('ACTIVE');

    socketA.off('call:ended', countEnded);
    const ended = once<{ callId: string; reason: string }>(socketA, 'call:ended');
    const endAck = await ack<CallAck>(socketA, 'call:end', { callId: call.id });
    expect(endAck.ok).toBe(true);
    expect(await ended).toMatchObject({ callId: call.id, reason: 'HANGUP' });
  }, 30_000);

  it('ignores call:busy from a second tab of the callee who already joined', async () => {
    const socketA = await connect(tokenA);
    const tab1 = await connect(tokenB);
    const tab2 = await connect(tokenB);

    const incoming1 = once<CallIncomingEvent>(tab1, 'call:incoming');
    const incoming2 = once<CallIncomingEvent>(tab2, 'call:incoming');
    const invited = await ack<CallAck>(socketA, 'call:invite', { conversationId, kind: 'AUDIO' });
    const call = invited.call as CallDTO;
    await Promise.all([incoming1, incoming2]);

    const accepted = await ack<CallAck>(tab1, 'call:accept', { callId: call.id });
    expect(accepted.call).toMatchObject({ status: 'ACTIVE' });

    let endedCount = 0;
    const countEnded = () => {
      endedCount += 1;
    };
    socketA.on('call:ended', countEnded);

    const busy = await ack<CallAck>(tab2, 'call:busy', { callId: call.id });
    expect(busy.ok).toBe(true);
    expect(busy.call).toMatchObject({ status: 'ACTIVE' });
    expect(
      busy.call?.participants.find((row) => row.userId !== call.initiatorId)?.state,
    ).toBe('JOINED');

    await sleep(200);
    expect(endedCount).toBe(0);
    const row = await prisma.call.findUniqueOrThrow({ where: { id: call.id } });
    expect(row.status).toBe('ACTIVE');

    socketA.off('call:ended', countEnded);
    const ended = once<{ callId: string; reason: string }>(socketA, 'call:ended');
    await ack<CallAck>(socketA, 'call:end', { callId: call.id });
    await ended;
  }, 30_000);

  it('broadcasts the CALL timeline message to the conversation', async () => {
    const chatA = await connect(tokenA, 'chat');
    const chatB = await connect(tokenB, 'chat');
    await sleep(200); // chat joins conversation rooms asynchronously on connect

    const socketA = await connect(tokenA);
    const toA = once<MessageDTO>(chatA, 'message:new');
    const toB = once<MessageDTO>(chatB, 'message:new');

    const invited = await ack<CallAck>(socketA, 'call:invite', { conversationId, kind: 'AUDIO' });
    const call = invited.call as CallDTO;

    const message = await toB;
    expect(message).toMatchObject({ conversationId, type: 'CALL' });
    expect(message.call).toMatchObject({ id: call.id, kind: 'AUDIO', status: 'RINGING' });
    expect((await toA).id).toBe(message.id);

    await ack<CallAck>(socketA, 'call:end', { callId: call.id });
  }, 30_000);

  it('republishes the CALL timeline message as the call status changes', async () => {
    const chatB = await connect(tokenB, 'chat');
    await sleep(200); // chat joins conversation rooms asynchronously on connect

    const socketA = await connect(tokenA);
    const socketB = await connect(tokenB);

    const created = once<MessageDTO>(chatB, 'message:new');
    const invited = await ack<CallAck>(socketA, 'call:invite', { conversationId, kind: 'VIDEO' });
    const call = invited.call as CallDTO;
    expect((await created).call).toMatchObject({ id: call.id, status: 'RINGING' });

    const answered = once<MessageDTO>(chatB, 'message:update');
    await ack<CallAck>(socketB, 'call:accept', { callId: call.id });
    expect((await answered).call).toMatchObject({ id: call.id, status: 'ACTIVE' });

    const ended = once<MessageDTO>(chatB, 'message:update');
    await ack<CallAck>(socketA, 'call:end', { callId: call.id });
    expect((await ended).call).toMatchObject({
      id: call.id,
      status: 'ENDED',
      durationSeconds: expect.any(Number),
    });

    const ringing = once<MessageDTO>(chatB, 'message:new');
    const second = await ack<CallAck>(socketA, 'call:invite', {
      conversationId,
      kind: 'AUDIO',
    });
    const secondCall = second.call as CallDTO;
    await ringing;

    const declined = once<MessageDTO>(chatB, 'message:update');
    await ack<CallAck>(socketB, 'call:decline', { callId: secondCall.id });
    expect((await declined).call).toMatchObject({ id: secondCall.id, status: 'DECLINED' });

    // B calls A and withdraws before an answer: the timeline records a miss.
    const ringingAgain = once<MessageDTO>(chatB, 'message:new');
    const third = await ack<CallAck>(socketB, 'call:invite', { conversationId, kind: 'AUDIO' });
    await ringingAgain;

    const missed = once<MessageDTO>(chatB, 'message:update');
    await ack<CallAck>(socketB, 'call:end', { callId: (third.call as CallDTO).id });
    expect((await missed).call).toMatchObject({
      id: (third.call as CallDTO).id,
      status: 'MISSED',
    });
  }, 30_000);
});
