import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const s3Port = 4569;
const bucket = 'voidlink-media';

// Must be set before the app modules read the environment.
process.env.NODE_ENV = 'test';
process.env.S3_ENDPOINT = `http://127.0.0.1:${s3Port}`;
process.env.S3_REGION = 'us-east-1';
process.env.S3_ACCESS_KEY_ID = 'S3RVER';
process.env.S3_SECRET_ACCESS_KEY = 'S3RVER';
process.env.S3_BUCKET = bucket;
// The sweep is invoked explicitly here, and grace windows are zero so the
// deletion rules are observable without waiting for wall-clock time.
process.env.MEDIA_SWEEP_DISABLED = 'true';
process.env.MEDIA_VIEW_ONCE_GRACE_SECONDS = '0';
process.env.MEDIA_ORPHAN_GRACE_SECONDS = '0';

const { default: S3rver } = await import('@20minutes/s3rver');
const { default: request } = await import('supertest');
const sharp = (await import('sharp')).default;
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');
const { sweepMediaLifecycle } = await import('../src/services/media-lifecycle.service');
const { viewOnceUrlTtlSeconds } = await import('../src/services/media.service');
const { headObject } = await import('../src/lib/storage');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);

const userA = {
  username: `sweep_a_${suffix}`,
  displayName: 'Sweep Ashka',
  email: `sweep_a_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userB = {
  username: `sweep_b_${suffix}`,
  displayName: 'Sweep Rune',
  email: `sweep_b_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

let s3Server: { close: () => Promise<void> } | null = null;
let tokenA = '';
let tokenB = '';
let conversationId = '';
let messageId = '';
let attachmentId = '';
let storageKey = '';
let thumbnailKey = '';
let signedUrl = '';

describe('media sweep after message deletion', () => {
  beforeAll(async () => {
    const server = new S3rver({
      port: s3Port,
      address: '127.0.0.1',
      silent: true,
      directory: mkdtempSync(path.join(tmpdir(), 'voidlink-sweep-s3-')),
      configureBuckets: [{ name: bucket }],
      allowMismatchedSignatures: true,
    });
    await server.run();
    s3Server = server as unknown as { close: () => Promise<void> };

    await prisma.user.deleteMany({
      where: { username: { in: [userA.username, userB.username] } },
    });

    const a = await request(app).post('/v1/auth/register').send(userA).expect(201);
    const b = await request(app).post('/v1/auth/register').send(userB).expect(201);
    tokenA = a.body.data.accessToken;
    tokenB = b.body.data.accessToken;

    const conversation = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenA))
      .send({ type: 'DIRECT', participantId: b.body.data.user.id })
      .expect(201);
    conversationId = conversation.body.data.conversation.id;

    const image = await sharp({
      create: { width: 320, height: 240, channels: 3, background: { r: 40, g: 120, b: 200 } },
    })
      .jpeg()
      .toBuffer();

    const presigned = await request(app)
      .post('/v1/uploads/presign')
      .set(auth(tokenA))
      .send({ kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: image.length })
      .expect(201);
    const upload = await fetch(presigned.body.data.url, {
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg' },
      body: image,
    });
    expect(upload.status).toBe(200);

    const completed = await request(app)
      .post(`/v1/uploads/${presigned.body.data.uploadId}/complete`)
      .set(auth(tokenA))
      .send({})
      .expect(200);
    attachmentId = completed.body.data.attachment.id;

    const sent = await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(tokenA))
      .send({ clientId: crypto.randomUUID(), attachmentIds: [attachmentId], body: 'delete me' })
      .expect(201);
    messageId = sent.body.data.message.id;
    signedUrl = sent.body.data.message.attachments[0].url;

    const row = await prisma.attachment.findUniqueOrThrow({ where: { id: attachmentId } });
    storageKey = row.storageKey;
    thumbnailKey = row.thumbnailKey ?? '';
    expect(thumbnailKey).not.toBe('');
  }, 60_000);

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { username: { in: [userA.username, userB.username] } },
    });
    await prisma.$disconnect();
    if (s3Server) await s3Server.close();
  });

  it('caps presigned uploads per kind so 100 MB videos are allowed', async () => {
    const video = await request(app)
      .post('/v1/uploads/presign')
      .set(auth(tokenA))
      .send({ kind: 'VIDEO', mimeType: 'video/mp4', sizeBytes: 100 * 1024 * 1024 })
      .expect(201);
    expect(video.body.data.url).toContain('X-Amz-Signature');
    expect(video.body.data.headers['content-type']).toBe('video/mp4');

    const oversizedVideo = await request(app)
      .post('/v1/uploads/presign')
      .set(auth(tokenA))
      .send({ kind: 'VIDEO', mimeType: 'video/mp4', sizeBytes: 100 * 1024 * 1024 + 1 })
      .expect(400);
    expect(oversizedVideo.body.error.code).toBe('VALIDATION_ERROR');

    // Images keep their smaller limit instead of inheriting the video one.
    const oversizedImage = await request(app)
      .post('/v1/uploads/presign')
      .set(auth(tokenA))
      .send({ kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: 16 * 1024 * 1024 })
      .expect(400);
    expect(oversizedImage.body.error.code).toBe('VALIDATION_ERROR');

    await request(app)
      .post('/v1/uploads/presign')
      .set(auth(tokenA))
      .send({ kind: 'FILE', mimeType: 'application/pdf', sizeBytes: 20 * 1024 * 1024 })
      .expect(201);
  });

  it('keeps the media and the issued URL when only a recipient deletes for me', async () => {
    await request(app)
      .delete(`/v1/messages/${messageId}`)
      .set(auth(tokenB))
      .send({ scope: 'me' })
      .expect(200);

    const sweep = await sweepMediaLifecycle();
    expect(sweep.failures).toBe(0);

    const row = await prisma.attachment.findUniqueOrThrow({ where: { id: attachmentId } });
    expect(row.purgedAt).toBeNull();

    // Both the original and its thumbnail are still in object storage.
    await expect(headObject(storageKey)).resolves.toBeTruthy();
    await expect(headObject(thumbnailKey)).resolves.toBeTruthy();

    // The URL already handed to clients keeps working.
    await request(app).get(signedUrl).expect(200);
  });

  it('eagerly purges the media and 404s the issued URL after delete for everyone', async () => {
    await request(app)
      .delete(`/v1/messages/${messageId}`)
      .set(auth(tokenA))
      .send({ scope: 'everyone' })
      .expect(200);

    // The delete call reclaims the objects itself; no sweep is needed.
    const row = await prisma.attachment.findUniqueOrThrow({ where: { id: attachmentId } });
    expect(row.purgedAt).toBeInstanceOf(Date);
    await expect(headObject(storageKey)).rejects.toBeTruthy();
    await expect(headObject(thumbnailKey)).rejects.toBeTruthy();
    await request(app).get(signedUrl).expect(404);

    const sweep = await sweepMediaLifecycle();
    expect(sweep.failures).toBe(0);
    expect(sweep.attachmentsPurged).toBe(0);
  });

  it('blocks media immediately after delete for everyone, before any sweep', async () => {
    const image = await sharp({
      create: { width: 160, height: 120, channels: 3, background: { r: 90, g: 30, b: 200 } },
    })
      .jpeg()
      .toBuffer();

    const uploadImage = async () => {
      const presigned = await request(app)
        .post('/v1/uploads/presign')
        .set(auth(tokenA))
        .send({ kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: image.length })
        .expect(201);
      await fetch(presigned.body.data.url, {
        method: 'PUT',
        headers: { 'content-type': 'image/jpeg' },
        body: image,
      });
      const completed = await request(app)
        .post(`/v1/uploads/${presigned.body.data.uploadId}/complete`)
        .set(auth(tokenA))
        .send({})
        .expect(200);
      return completed.body.data.attachment as { id: string };
    };

    const plain = await uploadImage();
    const viewOnceUpload = await uploadImage();

    const sentPlain = await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(tokenA))
      .send({ clientId: crypto.randomUUID(), attachmentIds: [plain.id], body: 'soon gone' })
      .expect(201);
    const plainMessageId = sentPlain.body.data.message.id as string;
    const plainUrl = sentPlain.body.data.message.attachments[0].url as string;

    const sentViewOnce = await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(tokenA))
      .send({ clientId: crypto.randomUUID(), attachmentIds: [viewOnceUpload.id], viewOnce: true })
      .expect(201);
    const viewOnceMessageId = sentViewOnce.body.data.message.id as string;
    expect(sentViewOnce.body.data.message.attachments[0].url).toBeNull();

    await request(app)
      .delete(`/v1/messages/${plainMessageId}`)
      .set(auth(tokenA))
      .send({ scope: 'everyone' })
      .expect(200);
    await request(app)
      .delete(`/v1/messages/${viewOnceMessageId}`)
      .set(auth(tokenA))
      .send({ scope: 'everyone' })
      .expect(200);

    // The delete call purged eagerly: no sweep is invoked in this test.
    const purged = await prisma.attachment.findUniqueOrThrow({ where: { id: plain.id } });
    expect(purged.purgedAt).toBeInstanceOf(Date);
    await expect(headObject(purged.storageKey)).rejects.toBeTruthy();

    const refresh = await request(app)
      .get(`/v1/attachments/${plain.id}/url`)
      .set(auth(tokenB));
    expect(refresh.status).toBe(404);
    expect(refresh.body.error.code).toBe('NOT_FOUND');

    const viewOpen = await request(app)
      .post(`/v1/attachments/${viewOnceUpload.id}/view`)
      .set(auth(tokenB));
    expect(viewOpen.status).toBe(404);

    const stale = await request(app).get(plainUrl);
    expect(stale.status).toBe(404);

    // The message-state guard alone refuses access, not just purgedAt: clear it
    // and the read paths still 404 while the message is tombstoned.
    await prisma.attachment.update({ where: { id: plain.id }, data: { purgedAt: null } });
    await prisma.attachment.update({ where: { id: viewOnceUpload.id }, data: { purgedAt: null } });

    const guardRefresh = await request(app)
      .get(`/v1/attachments/${plain.id}/url`)
      .set(auth(tokenB));
    expect(guardRefresh.status).toBe(404);

    const guardDelivery = await request(app).get(plainUrl);
    expect(guardDelivery.status).toBe(404);

    const guardViewOpen = await request(app)
      .post(`/v1/attachments/${viewOnceUpload.id}/view`)
      .set(auth(tokenB));
    expect(guardViewOpen.status).toBe(404);
  });

  it('caps the view-once delivery TTL by the grace window', async () => {
    expect(viewOnceUrlTtlSeconds(0)).toBe(30);
    expect(viewOnceUrlTtlSeconds(30)).toBe(30);
    expect(viewOnceUrlTtlSeconds(120)).toBe(120);
    expect(viewOnceUrlTtlSeconds(300)).toBe(300);
    expect(viewOnceUrlTtlSeconds(3600)).toBe(300);

    const image = await sharp({
      create: { width: 140, height: 100, channels: 3, background: { r: 200, g: 40, b: 90 } },
    })
      .jpeg()
      .toBuffer();

    const presigned = await request(app)
      .post('/v1/uploads/presign')
      .set(auth(tokenA))
      .send({ kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: image.length })
      .expect(201);
    await fetch(presigned.body.data.url, {
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg' },
      body: image,
    });
    const completed = await request(app)
      .post(`/v1/uploads/${presigned.body.data.uploadId}/complete`)
      .set(auth(tokenA))
      .send({})
      .expect(200);
    const attachmentId2 = completed.body.data.attachment.id as string;

    await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(tokenA))
      .send({ clientId: crypto.randomUUID(), attachmentIds: [attachmentId2], viewOnce: true })
      .expect(201);

    // This suite runs with a zero grace window, so the burn still gets the
    // minimum usable window instead of an already-expired link.
    const opened = await request(app)
      .post(`/v1/attachments/${attachmentId2}/view`)
      .set(auth(tokenB))
      .expect(200);
    const ttlSeconds = (Date.parse(opened.body.data.expiresAt) - Date.now()) / 1000;
    expect(ttlSeconds).toBeGreaterThan(20);
    expect(ttlSeconds).toBeLessThanOrEqual(31);
    await request(app).get(opened.body.data.url).expect(200);
  });

  it('keeps sweeping when one attachment booking fails', async () => {
    const image = await sharp({
      create: { width: 150, height: 110, channels: 3, background: { r: 30, g: 160, b: 120 } },
    })
      .jpeg()
      .toBuffer();

    const presigned = await request(app)
      .post('/v1/uploads/presign')
      .set(auth(tokenA))
      .send({ kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: image.length })
      .expect(201);
    await fetch(presigned.body.data.url, {
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg' },
      body: image,
    });
    const completed = await request(app)
      .post(`/v1/uploads/${presigned.body.data.uploadId}/complete`)
      .set(auth(tokenA))
      .send({})
      .expect(200);
    const attachment = completed.body.data.attachment as { id: string };

    const sent = await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(tokenA))
      .send({ clientId: crypto.randomUUID(), attachmentIds: [attachment.id], body: 'flaky purge' })
      .expect(201);
    const flakyMessageId = sent.body.data.message.id as string;

    // Simulate a delete whose eager purge failed: tombstoned message, media
    // still present and unpurged.
    await prisma.message.update({
      where: { id: flakyMessageId },
      data: { deletedForEveryone: true, deletedAt: new Date(), body: null },
    });

    // An expired upload in the same pass proves the sweep keeps going after a
    // bookkeeping error instead of aborting.
    const stale = await request(app)
      .post('/v1/uploads/presign')
      .set(auth(tokenA))
      .send({ kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: image.length })
      .expect(201);
    await prisma.upload.update({
      where: { id: stale.body.data.uploadId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const delegate = prisma.attachment as unknown as {
      updateMany: (...args: unknown[]) => Promise<{ count: number }>;
    };
    const originalUpdateMany = delegate.updateMany;
    let blocked = 0;
    delegate.updateMany = async () => {
      blocked += 1;
      throw new Error('bookkeeping unavailable');
    };

    let first: Awaited<ReturnType<typeof sweepMediaLifecycle>> | undefined;
    try {
      first = await sweepMediaLifecycle();
    } finally {
      delegate.updateMany = originalUpdateMany;
    }

    expect(first).toBeDefined();
    expect(blocked).toBeGreaterThanOrEqual(1);
    expect(first!.failures).toBeGreaterThanOrEqual(1);
    expect(first!.uploadsExpired).toBeGreaterThanOrEqual(1);

    const stuck = await prisma.attachment.findUniqueOrThrow({ where: { id: attachment.id } });
    expect(stuck.purgedAt).toBeNull();

    // The next pass retries the row; object deletion is idempotent.
    const retry = await sweepMediaLifecycle();
    expect(retry.failures).toBe(0);
    const recovered = await prisma.attachment.findUniqueOrThrow({ where: { id: attachment.id } });
    expect(recovered.purgedAt).toBeInstanceOf(Date);
  });
});
