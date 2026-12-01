import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io-client';
import type {
  CallAck,
  CallDTO,
  CallIncomingEvent,
  CallNotificationDTO,
  CallParticipantUpdate,
  NotificationReadEvent,
} from '@voidlink/shared';

// End-to-end over the real HTTP app, real database and real signaling sockets:
// two accounts, several tabs, and the notification ledger the Calls badge reads.
const { default: request } = await import('supertest');
const { createServer } = await import('node:http');
const { io: ioClient } = await import('socket.io-client');
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');
const { createSocketServers } = await import('../src/sockets');
const { sweepRingingCalls } = await import('../src/services/call.service');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const caller = {
  username: `flow_a_${suffix}`,
  displayName: 'Flow Ashka',
  email: `flow_a_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const callee = {
  username: `flow_b_${suffix}`,
  displayName: 'Flow Rune',
  email: `flow_b_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};

let callerToken = '';
let calleeToken = '';
let callerId = '';
let calleeId = '';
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

function ack<T>(
  socket: Socket,
  event: string,
  payload: unknown,
  timeoutMs = 5_000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timed out waiting for ${event} ack`)),
      timeoutMs,
    );
    socket.emit(event, payload, (result: T) => {
      clearTimeout(timer);
      resolve(result);
    });
  });
}

async function connect(token: string): Promise<Socket> {
  const socket = ioClient(`http://127.0.0.1:${port}/signaling`, {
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

const feed = (token: string) =>
  request(app).get('/v1/notifications').set(auth(token)).expect(200);

describe('call notification flow end to end', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({
      where: { username: { in: [caller.username, callee.username] } },
    });

    const a = await request(app).post('/v1/auth/register').send(caller).expect(201);
    const b = await request(app).post('/v1/auth/register').send(callee).expect(201);
    callerToken = a.body.data.accessToken;
    calleeToken = b.body.data.accessToken;
    callerId = a.body.data.user.id;
    calleeId = b.body.data.user.id;

    const direct = await request(app)
      .post('/v1/conversations')
      .set(auth(callerToken))
      .send({ type: 'DIRECT', participantId: calleeId })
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
    await prisma.notification.deleteMany({
      where: { userId: { in: [callerId, calleeId] } },
    });
    await prisma.conversation.deleteMany({ where: { id: conversationId } });
    await prisma.user.deleteMany({
      where: { username: { in: [caller.username, callee.username] } },
    });
    await prisma.$disconnect();
  });

  it('rings every callee tab, answers, and records no badge for an answered call', async () => {
    const callerTab = await connect(callerToken);
    const calleeTabOne = await connect(calleeToken);
    const calleeTabTwo = await connect(calleeToken);

    // The banner is driven by this event: who is calling, what kind, and when
    // the ring expires.
    const ringOne = once<CallIncomingEvent>(calleeTabOne, 'call:incoming');
    const ringTwo = once<CallIncomingEvent>(calleeTabTwo, 'call:incoming');
    const invited = await ack<CallAck>(callerTab, 'call:invite', {
      conversationId,
      kind: 'AUDIO',
    });
    expect(invited.ok).toBe(true);
    const call = invited.call as CallDTO;

    const [bannerOne, bannerTwo] = await Promise.all([ringOne, ringTwo]);
    expect(bannerOne).toMatchObject({
      callId: call.id,
      conversationId,
      kind: 'AUDIO',
      scope: 'DIRECT',
      from: { id: callerId, displayName: caller.displayName },
    });
    expect(Date.parse(bannerOne.expiresAt)).toBeGreaterThan(Date.now());
    expect(bannerTwo.callId).toBe(call.id);

    const joined = once<CallParticipantUpdate>(callerTab, 'call:participant');
    const accepted = await ack<CallAck>(calleeTabOne, 'call:accept', { callId: call.id });
    expect(accepted.call).toMatchObject({ status: 'ACTIVE' });
    expect((await joined).participant).toMatchObject({ userId: calleeId, state: 'JOINED' });

    // An answered call is not a missed call: neither side gets a badge.
    expect((await feed(callerToken)).body.data.unreadCount).toBe(0);
    expect((await feed(calleeToken)).body.data.unreadCount).toBe(0);

    const ended = once<{ callId: string; reason: string }>(callerTab, 'call:ended');
    await ack<CallAck>(callerTab, 'call:end', { callId: call.id });
    expect(await ended).toMatchObject({ callId: call.id, reason: 'HANGUP' });
    expect((await feed(calleeToken)).body.data.unreadCount).toBe(0);
  }, 30_000);

  it('notifies every caller tab of a decline and clears them all when read', async () => {
    const callerTabOne = await connect(callerToken);
    const callerTabTwo = await connect(callerToken);
    const calleeTab = await connect(calleeToken);

    const incoming = once<CallIncomingEvent>(calleeTab, 'call:incoming');
    const invited = await ack<CallAck>(callerTabOne, 'call:invite', {
      conversationId,
      kind: 'VIDEO',
    });
    const call = invited.call as CallDTO;
    await incoming;

    const pushedOne = once<CallNotificationDTO>(callerTabOne, 'call:notification');
    const pushedTwo = once<CallNotificationDTO>(callerTabTwo, 'call:notification');
    const declined = await ack<CallAck>(calleeTab, 'call:decline', { callId: call.id });
    expect(declined.call).toMatchObject({ status: 'DECLINED', endReason: 'DECLINED' });

    const [notificationOne, notificationTwo] = await Promise.all([pushedOne, pushedTwo]);
    expect(notificationOne).toMatchObject({
      callId: call.id,
      conversationId,
      kind: 'VIDEO',
      outcome: 'DECLINED',
      from: { id: calleeId, displayName: callee.displayName },
      readAt: null,
    });
    expect(notificationTwo.id).toBe(notificationOne.id);
    expect((await feed(callerToken)).body.data.unreadCount).toBe(1);

    // Reading in one tab must clear the badge in the other without a reload.
    const readOne = once<NotificationReadEvent>(callerTabOne, 'notification:read');
    const readTwo = once<NotificationReadEvent>(callerTabTwo, 'notification:read');
    const read = await request(app)
      .post('/v1/notifications/read')
      .set(auth(callerToken))
      .expect(200);
    expect(read.body.data.unreadCount).toBe(0);

    const [eventOne, eventTwo] = await Promise.all([readOne, readTwo]);
    expect(Date.parse(eventOne.readAt)).toBeGreaterThan(0);
    expect(eventTwo.readAt).toBe(eventOne.readAt);
    expect(eventOne.unreadCount).toBe(0);
    expect(eventTwo.unreadCount).toBe(0);
    // A tab reconnecting later gets the same truth from the unread feed, not
    // a replayed notification.
    expect((await feed(callerToken)).body.data.unreadCount).toBe(0);
    const reconnected = await connect(callerToken);
    reconnected.close();
  }, 30_000);

  it('records a ring-out for every callee tab and clears the badge when read', async () => {
    const callerTab = await connect(callerToken);
    const calleeTabOne = await connect(calleeToken);
    const calleeTabTwo = await connect(calleeToken);

    const ringOne = once<CallIncomingEvent>(calleeTabOne, 'call:incoming');
    const ringTwo = once<CallIncomingEvent>(calleeTabTwo, 'call:incoming');
    const invited = await ack<CallAck>(callerTab, 'call:invite', {
      conversationId,
      kind: 'AUDIO',
    });
    const call = invited.call as CallDTO;
    await Promise.all([ringOne, ringTwo]);

    const missedOne = once<CallNotificationDTO>(calleeTabOne, 'call:notification');
    const missedTwo = once<CallNotificationDTO>(calleeTabTwo, 'call:notification');
    const endedOne = once<{ callId: string; reason: string }>(calleeTabOne, 'call:ended');
    const endedTwo = once<{ callId: string; reason: string }>(calleeTabTwo, 'call:ended');

    // Backdate the ring window rather than waiting for the 45s timeout.
    await prisma.call.update({
      where: { id: call.id },
      data: { ringExpiresAt: new Date(Date.now() - 1_000) },
    });
    const swept = await sweepRingingCalls();
    expect(swept.map((row) => row.id)).toContain(call.id);

    const [missedNotice, missedNoticeTwo] = await Promise.all([missedOne, missedTwo]);
    expect(missedNotice).toMatchObject({
      callId: call.id,
      outcome: 'MISSED',
      from: { id: callerId, displayName: caller.displayName },
    });
    expect(missedNoticeTwo.id).toBe(missedNotice.id);
    expect(await endedOne).toMatchObject({ callId: call.id, reason: 'TIMEOUT' });
    expect(await endedTwo).toMatchObject({ callId: call.id, reason: 'TIMEOUT' });
    expect((await feed(calleeToken)).body.data.unreadCount).toBe(1);

    const readOne = once<NotificationReadEvent>(calleeTabOne, 'notification:read');
    const readTwo = once<NotificationReadEvent>(calleeTabTwo, 'notification:read');
    await request(app).post('/v1/notifications/read').set(auth(calleeToken)).expect(200);
    await Promise.all([readOne, readTwo]);
    expect((await feed(calleeToken)).body.data.unreadCount).toBe(0);
  }, 30_000);

  it('carries the unread remainder so a badge above the feed cap clears', async () => {
    // 25 misses exist but the unread feed stops at 20 rows, so a tab holding
    // those rows cannot work out the badge (25) by counting them.
    const seeds = Array.from({ length: 25 }, (_, index) => ({
      id: `call.seed.${suffix}.${index}`,
      userId: callerId,
      type: 'CALL_MISSED' as const,
      payload: {
        callId: `seed-call-${index}`,
        conversationId,
        kind: 'AUDIO' as const,
        outcome: 'MISSED' as const,
        fromUserId: calleeId,
        fromDisplayName: callee.displayName,
        fromAvatarUrl: null,
      },
    }));
    await prisma.notification.createMany({ data: seeds, skipDuplicates: true });

    const before = (await feed(callerToken)).body.data;
    expect(before.unreadCount).toBe(25);
    expect(before.notifications).toHaveLength(20);

    const tab = await connect(callerToken);
    const readEvent = once<NotificationReadEvent>(tab, 'notification:read');
    const read = await request(app)
      .post('/v1/notifications/read')
      .set(auth(callerToken))
      .expect(200);
    expect(read.body.data.unreadCount).toBe(0);

    // The event names the server's remainder, not the rows a single tab saw.
    expect((await readEvent).unreadCount).toBe(0);
    expect((await feed(callerToken)).body.data.unreadCount).toBe(0);
  }, 30_000);
});
