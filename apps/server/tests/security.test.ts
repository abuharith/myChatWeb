import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'socket.io-client';
import type { SendAck } from '@voidlink/shared';

const s3Port = 4571;
const bucket = 'voidlink-media';

process.env.NODE_ENV = 'test';
process.env.S3_ENDPOINT = `http://127.0.0.1:${s3Port}`;
process.env.S3_REGION = 'us-east-1';
process.env.S3_ACCESS_KEY_ID = 'S3RVER';
process.env.S3_SECRET_ACCESS_KEY = 'S3RVER';
process.env.S3_BUCKET = bucket;
process.env.MEDIA_SWEEP_DISABLED = 'true';

const { default: S3rver } = await import('@20minutes/s3rver');
const { default: request } = await import('supertest');
const sharp = (await import('sharp')).default;
const { createServer } = await import('node:http');
const { io: ioClient } = await import('socket.io-client');
const { createApp } = await import('../src/app');
const { env } = await import('../src/config/env');
const { prisma } = await import('../src/lib/prisma');
const { createSocketServers } = await import('../src/sockets');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const account = (name: string) => ({
  username: `sec_${name}_${suffix}`,
  displayName: `Security ${name}`,
  email: `sec_${name}_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
});

const owner = account('owner');
const peer = account('peer');
const outsider = account('outsider');
const suspended = account('banned');
const usernames = [owner.username, peer.username, outsider.username, suspended.username];
const WRONG_CODE = 'AAAA-BBBB-CCCC-DDDD';

let s3Server: { close: () => Promise<void> } | null = null;
let ownerToken = '';
let peerToken = '';
let outsiderToken = '';
let suspendedRecoveryCode = '';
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

function presign(
  token: string,
  kind: 'IMAGE' | 'FILE' | 'VIDEO' | 'AUDIO' | 'VOICE',
  mimeType: string,
  sizeBytes: number,
) {
  return request(app)
    .post('/v1/uploads/presign')
    .set(auth(token))
    .send({ kind, mimeType, sizeBytes });
}

async function putObject(url: string, body: Buffer, contentType: string) {
  return fetch(url, { method: 'PUT', headers: { 'content-type': contentType }, body });
}

function completeUpload(token: string, uploadId: string) {
  return request(app)
    .post(`/v1/uploads/${uploadId}/complete`)
    .set(auth(token))
    .send({});
}

async function sendAttachment(token: string, attachmentId: string) {
  const sent = await request(app)
    .post(`/v1/conversations/${conversationId}/messages`)
    .set(auth(token))
    .send({ clientId: crypto.randomUUID(), attachmentIds: [attachmentId], body: 'media' })
    .expect(201);
  return sent.body.data.message.attachments[0] as { url: string };
}

describe('security pass', () => {
  beforeAll(async () => {
    const server = new S3rver({
      port: s3Port,
      address: '127.0.0.1',
      silent: true,
      directory: mkdtempSync(path.join(tmpdir(), 'voidlink-security-s3-')),
      configureBuckets: [{ name: bucket }],
      allowMismatchedSignatures: true,
    });
    await server.run();
    s3Server = server as unknown as { close: () => Promise<void> };

    await prisma.user.deleteMany({ where: { username: { in: usernames } } });
    const a = await request(app).post('/v1/auth/register').send(owner).expect(201);
    const b = await request(app).post('/v1/auth/register').send(peer).expect(201);
    const c = await request(app).post('/v1/auth/register').send(outsider).expect(201);
    const d = await request(app).post('/v1/auth/register').send(suspended).expect(201);
    ownerToken = a.body.data.accessToken as string;
    peerToken = b.body.data.accessToken as string;
    outsiderToken = c.body.data.accessToken as string;
    suspendedRecoveryCode = d.body.data.recoveryCode as string;
    ownerId = a.body.data.user.id as string;
    peerId = b.body.data.user.id as string;

    await prisma.user.update({
      where: { id: d.body.data.user.id as string },
      data: { bannedAt: new Date(), banReason: 'Security test' },
    });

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
    await prisma.upload.deleteMany({ where: { userId: ownerId } });
    await prisma.user.deleteMany({ where: { username: { in: usernames } } });
    await prisma.$disconnect();
    if (s3Server) await s3Server.close();
  });

  it('allows CORS only for the configured app origin and sets API security headers', async () => {
    const allowed = await request(app)
      .options('/v1/auth/login')
      .set('Origin', env.WEB_ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,authorization');
    expect([200, 204]).toContain(allowed.status);
    expect(allowed.headers['access-control-allow-origin']).toBe(env.WEB_ORIGIN);
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    const health = await request(app).get('/v1/health').set('Origin', 'https://evil.example').expect(200);
    expect(health.headers['access-control-allow-origin']).toBeUndefined();
    expect(health.headers['content-security-policy']).toContain("default-src 'none'");
    expect(health.headers['x-content-type-options']).toBe('nosniff');
    expect(health.headers['x-frame-options']).toBe('DENY');
    expect(health.headers['referrer-policy']).toBe('no-referrer');
  });

  it('does not reveal account existence or ban state on sign-in and reset', async () => {
    const unknownLogin = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: `missing_${suffix}`, password: 'some-wrong-password' })
      .expect(401);
    const wrongPassword = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: owner.username, password: 'some-wrong-password' })
      .expect(401);
    expect(wrongPassword.body).toEqual(unknownLogin.body);
    expect(wrongPassword.body.error.message).toBe('Invalid credentials');

    // A wrong password on a banned account looks exactly like any other miss.
    const bannedWrongPassword = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: suspended.username, password: 'some-wrong-password' })
      .expect(401);
    expect(bannedWrongPassword.body).toEqual(unknownLogin.body);

    const bannedRightPassword = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: suspended.username, password: suspended.password })
      .expect(403);
    expect(bannedRightPassword.body.error.message).toBe('This account is suspended');

    const resetPassword = (identifier: string, recoveryCode: string) =>
      request(app).post('/v1/auth/reset-password').send({
        identifier,
        recoveryCode,
        newPassword: 'a-brand-new-password-123',
      });

    const unknownReset = await resetPassword(`missing_${suffix}`, WRONG_CODE).expect(401);
    const wrongCodeReset = await resetPassword(owner.username, WRONG_CODE).expect(401);
    expect(wrongCodeReset.body).toEqual(unknownReset.body);
    expect(wrongCodeReset.body.error.message).toBe('That username or recovery code is not correct');

    const bannedWrongCode = await resetPassword(suspended.username, WRONG_CODE).expect(401);
    expect(bannedWrongCode.body).toEqual(unknownReset.body);

    const bannedRightCode = await resetPassword(suspended.username, suspendedRecoveryCode).expect(403);
    expect(bannedRightCode.body.error.message).toBe('This account is suspended');
  });

  it('caps presigned upload links at 15 minutes and rejects oversized declares', async () => {
    const response = await presign(ownerToken, 'FILE', 'text/plain', 100).expect(201);
    uploadIds.push(response.body.data.uploadId as string);
    expect(response.body.data.expiresIn).toBe(900);
    const url = new URL(response.body.data.url as string);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');

    const tooLarge = await presign(ownerToken, 'FILE', 'text/plain', 25 * 1024 * 1024 + 1);
    expect(tooLarge.status).toBe(400);
  });

  it('rejects a file whose bytes do not match its declared type', async () => {
    const markup = Buffer.from('<!doctype html><html><script>alert(1)</script></html>');

    const fakeImage = await presign(ownerToken, 'IMAGE', 'image/png', markup.length).expect(201);
    uploadIds.push(fakeImage.body.data.uploadId as string);
    await putObject(fakeImage.body.data.url as string, markup, 'image/png');
    const fakeComplete = await completeUpload(ownerToken, fakeImage.body.data.uploadId as string);
    expect(fakeComplete.status).toBe(400);
    expect(fakeComplete.body.error.message).toBe('The file content does not match its type');

    // Markup declared as a text file is also refused, so a chat file cannot
    // turn into a web page when served.
    const fakeText = await presign(ownerToken, 'FILE', 'text/plain', markup.length).expect(201);
    uploadIds.push(fakeText.body.data.uploadId as string);
    await putObject(fakeText.body.data.url as string, markup, 'text/plain');
    const fakeTextComplete = await completeUpload(ownerToken, fakeText.body.data.uploadId as string);
    expect(fakeTextComplete.status).toBe(400);
    expect(fakeTextComplete.body.error.message).toBe('The file content does not match its type');

    // Both stay PENDING and are never attached.
    const rows = await prisma.upload.findMany({
      where: { id: { in: [fakeImage.body.data.uploadId as string, fakeText.body.data.uploadId as string] } },
      include: { attachment: true },
    });
    expect(rows.every((row) => row.status === 'PENDING' && row.attachment === null)).toBe(true);

    const svg = await presign(ownerToken, 'IMAGE', 'image/svg+xml', 100);
    expect(svg.status).toBe(400);
  });

  it('serves images inline and files as attachments with nosniff and a sandbox CSP', async () => {
    const image = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 10, g: 120, b: 180 } },
    })
      .png()
      .toBuffer();
    const imagePresign = await presign(ownerToken, 'IMAGE', 'image/png', image.length).expect(201);
    uploadIds.push(imagePresign.body.data.uploadId as string);
    const imagePut = await putObject(imagePresign.body.data.url as string, image, 'image/png');
    expect(imagePut.status).toBe(200);
    const imageDone = await completeUpload(ownerToken, imagePresign.body.data.uploadId as string).expect(200);
    const imageAttachmentId = imageDone.body.data.attachment.id as string;
    attachmentIds.push(imageAttachmentId);
    const imageSent = await sendAttachment(ownerToken, imageAttachmentId);

    const imageDelivery = await request(app).get(imageSent.url).expect(200);
    expect(imageDelivery.headers['content-type']).toBe('image/png');
    expect(imageDelivery.headers['content-disposition']).toBe('inline; filename="voidlink-image.png"');
    expect(imageDelivery.headers['x-content-type-options']).toBe('nosniff');
    expect(imageDelivery.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(imageDelivery.headers['cross-origin-resource-policy']).toBe('same-origin');

    const text = Buffer.from('plain notes for the chat\n');
    const filePresign = await presign(ownerToken, 'FILE', 'text/plain', text.length).expect(201);
    uploadIds.push(filePresign.body.data.uploadId as string);
    const filePut = await putObject(filePresign.body.data.url as string, text, 'text/plain');
    expect(filePut.status).toBe(200);
    const fileDone = await completeUpload(ownerToken, filePresign.body.data.uploadId as string).expect(200);
    const fileAttachmentId = fileDone.body.data.attachment.id as string;
    attachmentIds.push(fileAttachmentId);
    const fileSent = await sendAttachment(ownerToken, fileAttachmentId);

    const fileDelivery = await request(app).get(fileSent.url).expect(200);
    expect(fileDelivery.headers['content-type']).toMatch(/^text\/plain/);
    expect(fileDelivery.headers['content-disposition']).toBe('attachment; filename="voidlink-file.txt"');
    expect(fileDelivery.headers['x-content-type-options']).toBe('nosniff');
    expect(fileDelivery.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
  });

  it('accepts audio/x-m4a uploads and stores them as audio/mp4', async () => {
    const m4a = Buffer.concat([
      Buffer.from([0, 0, 0, 20]),
      Buffer.from('ftypM4A '),
      Buffer.from([0, 0, 0, 0]),
    ]);
    const presigned = await presign(ownerToken, 'AUDIO', 'audio/x-m4a', m4a.length).expect(201);
    uploadIds.push(presigned.body.data.uploadId as string);
    expect(presigned.body.data.key).toMatch(/\.m4a$/);
    expect(presigned.body.data.headers['content-type']).toBe('audio/mp4');

    const put = await putObject(presigned.body.data.url as string, m4a, 'audio/mp4');
    expect(put.status).toBe(200);
    const completed = await request(app)
      .post(`/v1/uploads/${presigned.body.data.uploadId as string}/complete`)
      .set(auth(ownerToken))
      .send({ durationMs: 1000 })
      .expect(200);
    const attachmentId = completed.body.data.attachment.id as string;
    attachmentIds.push(attachmentId);
    expect(completed.body.data.attachment.mimeType).toBe('audio/mp4');

    const stored = await prisma.attachment.findUniqueOrThrow({ where: { id: attachmentId } });
    expect(stored.mimeType).toBe('audio/mp4');
    const sent = await sendAttachment(ownerToken, attachmentId);
    const delivery = await request(app).get(sent.url).expect(200);
    expect(delivery.headers['content-type']).toBe('audio/mp4');
    expect(delivery.headers['content-disposition']).toBe('inline; filename="voidlink-audio.m4a"');
  });

  it('refuses outsider socket sends and does not let them join a conversation room', async () => {
    const messagesBefore = await prisma.message.count({ where: { conversationId } });
    const chat = await connect(outsiderToken);
    const ack = await sendAck(chat, {
      conversationId,
      clientId: crypto.randomUUID(),
      type: 'TEXT',
      body: 'let me in',
    });
    expect(ack.ok).toBe(false);
    expect(ack.error).toBe('You are not part of this conversation');
    expect(await prisma.message.count({ where: { conversationId } })).toBe(messagesBefore);

    // Even after asking to join the room, an outsider receives no broadcasts.
    chat.emit('conversation:join', { conversationId });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const seen: string[] = [];
    chat.on('message:new', (message: { conversationId: string }) => seen.push(message.conversationId));
    const peerSocket = await connect(peerToken);
    const memberAck = await sendAck(peerSocket, {
      conversationId,
      clientId: crypto.randomUUID(),
      type: 'TEXT',
      body: 'members only',
    });
    expect(memberAck.ok).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(seen).toEqual([]);
  });
});
