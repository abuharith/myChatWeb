import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io-client';
import type { SessionRevokedEvent } from '@voidlink/shared';

// Token version over the real app, database and sockets: sign-out-all, a ban
// and a password reset must stop HTTP access and live sockets at once.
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
  username: `tv_${name}_${suffix}`,
  displayName: `Token ${name}`,
  email: `tv_${name}_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
});

const owner = account('owner');
const admin = account('admin');
const target = account('target');
const resetter = account('reset');
const allUsernames = [owner.username, admin.username, target.username, resetter.username];

let httpServer: HttpServer;
let port = 0;
const sockets: Socket[] = [];

function cookieOf(response: { headers: Record<string, unknown> }): string {
  const raw = response.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : [String(raw ?? '')];
  const cookie = list.find((entry) => entry.startsWith('voidlink_rt='));
  if (!cookie) throw new Error('refresh cookie missing');
  return cookie.split(';')[0] ?? '';
}

async function connect(token: string, namespace = 'chat'): Promise<Socket> {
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

async function expectRejected(token: string, namespace = 'chat'): Promise<void> {
  const socket = ioClient(`http://127.0.0.1:${port}/${namespace}`, {
    auth: { token },
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
  });
  sockets.push(socket);
  const error = await new Promise<Error>((resolve, reject) => {
    socket.once('connect', () => reject(new Error('socket connected with a stale token')));
    socket.once('connect_error', resolve);
  });
  expect(error.message).toBe('unauthorized');
}

/** Resolves once the server closes the socket, keeping the last event before it. */
function waitForClosed(socket: Socket, timeoutMs = 5_000) {
  return new Promise<{ event: SessionRevokedEvent | undefined; reason: string }>((resolve, reject) => {
    let event: SessionRevokedEvent | undefined;
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('timed out waiting for the socket to close'));
    }, timeoutMs);
    const onRevoked = (payload: SessionRevokedEvent) => {
      event = payload;
    };
    const onDisconnect = (reason: string) => {
      cleanup();
      resolve({ event, reason });
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.off('session:revoked', onRevoked);
      socket.off('disconnect', onDisconnect);
    };
    socket.on('session:revoked', onRevoked);
    socket.on('disconnect', onDisconnect);
  });
}

describe('token version', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { username: { in: allUsernames } } });
    const createdAdmin = await request(app).post('/v1/auth/register').send(admin).expect(201);
    await prisma.user.update({
      where: { id: createdAdmin.body.data.user.id as string },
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
    await prisma.user.deleteMany({ where: { username: { in: allUsernames } } });
    await prisma.$disconnect();
  });

  it('signs out every device at once for HTTP, refresh and live sockets', async () => {
    const first = await request(app).post('/v1/auth/register').send(owner).expect(201);
    const firstToken = first.body.data.accessToken as string;
    const firstCookie = cookieOf(first);
    const second = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: owner.username, password: owner.password })
      .expect(200);
    const secondToken = second.body.data.accessToken as string;
    const secondCookie = cookieOf(second);

    const chatOne = await connect(firstToken, 'chat');
    const presenceOne = await connect(firstToken, 'presence');
    const signalingOne = await connect(firstToken, 'signaling');
    const chatTwo = await connect(secondToken, 'chat');
    const closed = [
      waitForClosed(chatOne),
      waitForClosed(presenceOne),
      waitForClosed(signalingOne),
      waitForClosed(chatTwo),
    ];

    const result = await request(app)
      .delete('/v1/users/me/sessions')
      .set(auth(firstToken))
      .expect(200);
    expect(result.body.data.revoked).toBe(true);
    expect(result.body.data.count).toBeGreaterThanOrEqual(2);

    for (const outcome of await Promise.all(closed)) {
      expect(outcome.event?.reason).toBe('signed_out_all');
      expect(outcome.reason).toBe('io server disconnect');
    }

    const stale = await request(app).get('/v1/auth/me').set(auth(firstToken)).expect(401);
    expect(stale.body.error.message).toBe('Session ended, please sign in again');
    await request(app).get('/v1/conversations').set(auth(secondToken)).expect(401);
    await request(app).post('/v1/auth/refresh').set('Cookie', firstCookie).expect(401);
    await request(app).post('/v1/auth/refresh').set('Cookie', secondCookie).expect(401);
    await expectRejected(firstToken);
    await expectRejected(secondToken, 'presence');

    // A fresh sign-in gets the new version and works again.
    const again = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: owner.username, password: owner.password })
      .expect(200);
    const freshToken = again.body.data.accessToken as string;
    await request(app).get('/v1/auth/me').set(auth(freshToken)).expect(200);
    const freshSocket = await connect(freshToken);
    freshSocket.disconnect();
  });

  it('stops a banned account at once on HTTP and closes its live sockets', async () => {
    const created = await request(app).post('/v1/auth/register').send(target).expect(201);
    const targetToken = created.body.data.accessToken as string;
    const targetId = created.body.data.user.id as string;

    const adminLogin = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: admin.username, password: admin.password })
      .expect(200);
    const adminToken = adminLogin.body.data.accessToken as string;
    const ownerLogin = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: owner.username, password: owner.password })
      .expect(200);
    const ownerToken = ownerLogin.body.data.accessToken as string;

    const socket = await connect(targetToken);
    const closed = waitForClosed(socket);

    const report = await request(app)
      .post('/v1/contacts/reports')
      .set(auth(ownerToken))
      .send({ userId: targetId, category: 'OTHER', details: 'Ban check' })
      .expect(201);
    const reportId = report.body.data.report.id as string;
    await request(app)
      .post(`/v1/admin/reports/${reportId}/ban`)
      .set(auth(adminToken))
      .send({ note: 'Ban check' })
      .expect(200);

    const outcome = await closed;
    expect(outcome.event?.reason).toBe('banned');
    expect(outcome.reason).toBe('io server disconnect');

    const me = await request(app).get('/v1/auth/me').set(auth(targetToken)).expect(403);
    expect(me.body.error.message).toBe('This account is suspended');
    await expectRejected(targetToken);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: targetId } });
    expect(row.bannedAt).not.toBeNull();
    expect(row.tokenVersion).toBe(1);
  });

  it('stops old HTTP tokens and sockets at once after a password reset', async () => {
    const created = await request(app).post('/v1/auth/register').send(resetter).expect(201);
    const oldToken = created.body.data.accessToken as string;
    const oldCookie = cookieOf(created);
    const recoveryCode = created.body.data.recoveryCode as string;

    const chat = await connect(oldToken, 'chat');
    const presence = await connect(oldToken, 'presence');
    const closed = [waitForClosed(chat), waitForClosed(presence)];

    const newPassword = 'a-brand-new-password';
    const reset = await request(app)
      .post('/v1/auth/reset-password')
      .send({ identifier: resetter.username, recoveryCode, newPassword })
      .expect(200);
    const newToken = reset.body.data.accessToken as string;

    for (const outcome of await Promise.all(closed)) {
      expect(outcome.event?.reason).toBe('password_reset');
      expect(outcome.reason).toBe('io server disconnect');
    }

    const stale = await request(app).get('/v1/auth/me').set(auth(oldToken)).expect(401);
    expect(stale.body.error.message).toBe('Session ended, please sign in again');
    await request(app).post('/v1/auth/refresh').set('Cookie', oldCookie).expect(401);
    await expectRejected(oldToken);
    await request(app).get('/v1/auth/me').set(auth(newToken)).expect(200);
  });
});
