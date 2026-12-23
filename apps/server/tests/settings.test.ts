import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io-client';
import type { ReceiptUpdate } from '@voidlink/shared';

// Settings over the real app, database and sockets: what a toggle stores, and
// what the server stops sending when a privacy flag is off.
const { default: request } = await import('supertest');
const { createServer } = await import('node:http');
const { io: ioClient } = await import('socket.io-client');
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');
const { createSocketServers } = await import('../src/sockets');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const reader = {
  username: `set_a_${suffix}`,
  displayName: 'Set Ashka',
  email: `set_a_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const peer = {
  username: `set_b_${suffix}`,
  displayName: 'Set Rune',
  email: `set_b_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};

let readerToken = '';
let peerToken = '';
let readerId = '';
let peerId = '';
let conversationId = '';
let httpServer: HttpServer;
let port = 0;
const sockets: Socket[] = [];

/** Waits up to `ms` for an event; resolves null when nothing arrives. */
function nextEvent<T>(socket: Socket, event: string, ms = 1_000): Promise<T | null> {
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
  return socket;
}

const cookieOf = (response: { headers: Record<string, unknown> }): string => {
  const raw = response.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : [String(raw ?? '')];
  const cookie = list.find((entry) => entry.startsWith('voidlink_rt='));
  return cookie?.split(';')[0] ?? '';
};

async function send(text: string): Promise<string> {
  const response = await request(app)
    .post(`/v1/conversations/${conversationId}/messages`)
    .set(auth(peerToken))
    .send({ clientId: crypto.randomUUID(), type: 'TEXT', body: text })
    .expect(201);
  return response.body.data.message.id as string;
}

describe('settings', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({
      where: { username: { in: [reader.username, peer.username] } },
    });

    const a = await request(app).post('/v1/auth/register').send(reader).expect(201);
    const b = await request(app).post('/v1/auth/register').send(peer).expect(201);
    readerToken = a.body.data.accessToken;
    peerToken = b.body.data.accessToken;
    readerId = a.body.data.user.id;
    peerId = b.body.data.user.id;

    const direct = await request(app)
      .post('/v1/conversations')
      .set(auth(readerToken))
      .send({ type: 'DIRECT', participantId: peerId })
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
    await prisma.session.deleteMany({ where: { userId: { in: [readerId, peerId] } } });
    await prisma.conversation.deleteMany({ where: { id: conversationId } });
    await prisma.user.deleteMany({
      where: { username: { in: [reader.username, peer.username] } },
    });
    await prisma.$disconnect();
  });

  it('serves the defaults, then stores what was patched', async () => {
    const defaults = await request(app)
      .get('/v1/users/me/settings')
      .set(auth(readerToken))
      .expect(200);
    expect(defaults.body.data.readReceipts).toBe(true);
    expect(defaults.body.data.masterVolume).toBeCloseTo(0.7);
    expect(defaults.body.data.highContrast).toBe(false);
    expect(defaults.body.data.largerText).toBe(false);

    const patched = await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(readerToken))
      .send({
        themeIntensity: 1.2,
        soundPack: 'silent',
        lowPowerMode: true,
        masterVolume: 0.3,
      })
      .expect(200);
    expect(patched.body.data).toMatchObject({
      themeIntensity: 1.2,
      soundPack: 'silent',
      lowPowerMode: true,
      masterVolume: 0.3,
    });

    // Read back through a fresh request, which is what a reload does.
    const reloaded = await request(app)
      .get('/v1/users/me/settings')
      .set(auth(readerToken))
      .expect(200);
    expect(reloaded.body.data).toEqual(patched.body.data);
  });

  it('rejects a value outside the allowed range', async () => {
    await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(readerToken))
      .send({ themeIntensity: 9, masterVolume: -1 })
      .expect(400);
    await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(readerToken))
      .send({ themeIntensity: 0.5, masterVolume: 2 })
      .expect(400);
  });

  it('stores the High contrast and Larger text switches on the account', async () => {
    const patched = await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(readerToken))
      .send({ highContrast: true, largerText: true })
      .expect(200);
    expect(patched.body.data).toMatchObject({ highContrast: true, largerText: true });

    const reloaded = await request(app)
      .get('/v1/users/me/settings')
      .set(auth(readerToken))
      .expect(200);
    expect(reloaded.body.data).toMatchObject({ highContrast: true, largerText: true });

    await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(readerToken))
      .send({ highContrast: 'yes' })
      .expect(400);

    const off = await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(readerToken))
      .send({ highContrast: false, largerText: false })
      .expect(200);
    expect(off.body.data).toMatchObject({ highContrast: false, largerText: false });
  });

  it('stores a quiet-hours window on the account clock', async () => {
    const patched = await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(readerToken))
      .send({ dndStartsAt: '22:00', dndEndsAt: '07:00', timeZone: 'Europe/Berlin' })
      .expect(200);
    expect(patched.body.data).toMatchObject({
      dndStartsAt: '22:00',
      dndEndsAt: '07:00',
      timeZone: 'Europe/Berlin',
    });

    const reloaded = await request(app)
      .get('/v1/users/me/settings')
      .set(auth(readerToken))
      .expect(200);
    expect(reloaded.body.data.dndStartsAt).toBe('22:00');
    expect(reloaded.body.data.timeZone).toBe('Europe/Berlin');

    // A zone-only save is what the app sends on its own after a trip: the
    // window must stay exactly as the person set it.
    const moved = await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(readerToken))
      .send({ timeZone: 'Asia/Tokyo' })
      .expect(200);
    expect(moved.body.data).toMatchObject({
      dndStartsAt: '22:00',
      dndEndsAt: '07:00',
      timeZone: 'Asia/Tokyo',
    });
    const afterTrip = await request(app)
      .get('/v1/users/me/settings')
      .set(auth(readerToken))
      .expect(200);
    expect(afterTrip.body.data.dndStartsAt).toBe('22:00');
    expect(afterTrip.body.data.dndEndsAt).toBe('07:00');

    // A bad time and an unknown zone are refused before they reach the row.
    await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(readerToken))
      .send({ dndStartsAt: '25:00' })
      .expect(400);
    await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(readerToken))
      .send({ timeZone: 'Mars/Olympus' })
      .expect(400);

    // Turning the window off clears both ends.
    const cleared = await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(readerToken))
      .send({ dndStartsAt: null, dndEndsAt: null })
      .expect(200);
    expect(cleared.body.data.dndStartsAt).toBeNull();
    expect(cleared.body.data.dndEndsAt).toBeNull();
  });

  it('changes the profile the shell shows', async () => {
    await request(app)
      .patch('/v1/users/me')
      .set(auth(readerToken))
      .send({ displayName: 'Set Ashka Renamed' })
      .expect(200);

    const me = await request(app).get('/v1/auth/me').set(auth(readerToken)).expect(200);
    expect(me.body.data.user.displayName).toBe('Set Ashka Renamed');
  });

  it('lists sessions and signs a removed one out', async () => {
    const second = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: reader.username, password: reader.password })
      .expect(200);
    const secondCookie = cookieOf(second);
    const secondToken = second.body.data.accessToken as string;

    const listed = await request(app)
      .get('/v1/users/me/sessions')
      .set(auth(secondToken))
      .set('x-refresh-token', secondCookie.replace('voidlink_rt=', ''))
      .expect(200);
    const sessions = listed.body.data as Array<{ id: string; current: boolean }>;
    expect(sessions.length).toBeGreaterThanOrEqual(1);
    const current = sessions.find((session) => session.current);
    expect(current).toBeTruthy();

    // Sign out every other session; the one that asked stays.
    for (const session of sessions) {
      if (session.current) continue;
      await request(app)
        .delete(`/v1/users/me/sessions/${session.id}`)
        .set(auth(secondToken))
        .expect(200);
      break;
    }

    const after = await request(app)
      .get('/v1/users/me/sessions')
      .set(auth(secondToken))
      .set('x-refresh-token', secondCookie.replace('voidlink_rt=', ''))
      .expect(200);
    expect(after.body.data.length).toBeLessThan(sessions.length);
  });

  it('sends no read receipt when the reader turned them off', async () => {
    const peerSocket = await connect(peerToken);
    peerSocket.emit('conversation:join', { conversationId });
    const readerSocket = await connect(readerToken);
    await new Promise((resolve) => setTimeout(resolve, 150));

    await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(readerToken))
      .send({ readReceipts: false })
      .expect(200);

    await send('first under a sealed receipt');
    const sealed = nextEvent<ReceiptUpdate>(peerSocket, 'receipt:update', 600);
    readerSocket.emit('message:read', { conversationId });
    expect(await sealed).toBeNull();

    // Reading is still recorded, so turning receipts back on does not lose it.
    await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(readerToken))
      .send({ readReceipts: true })
      .expect(200);

    await send('second with the receipt open');
    const received = nextEvent<ReceiptUpdate>(peerSocket, 'receipt:update', 4_000);
    readerSocket.emit('message:read', { conversationId });
    const update = await received;
    expect(update).not.toBeNull();
    expect(update?.state).toBe('READ');
    expect(update?.userId).toBe(readerId);
  }, 30_000);

  it('hides the last-seen time from other people', async () => {
    await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(readerToken))
      .send({ lastSeenVisible: false })
      .expect(200);

    const peerView = await request(app)
      .get('/v1/conversations')
      .set(auth(peerToken))
      .expect(200);
    const peerSummary = peerView.body.data.conversations[0].peer as {
      id: string;
      lastSeenAt: string | null;
    };
    if (peerSummary.id === readerId) expect(peerSummary.lastSeenAt).toBeNull();
  });
});
