import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const s3Port = 4571;
const bucket = 'voidlink-media';

// Must be set before the app modules read the environment.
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
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');
const { headObject } = await import('../src/lib/storage');
const { storageReport } = await import('../src/services/storage.service');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const accounts = {
  admin: {
    username: `sto_a_${suffix}`,
    displayName: 'Storage Admin',
    email: `sto_a_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
  sender: {
    username: `sto_b_${suffix}`,
    displayName: 'Storage Sender',
    email: `sto_b_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
  friend: {
    username: `sto_c_${suffix}`,
    displayName: 'Storage Friend',
    email: `sto_c_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
};

type Key = keyof typeof accounts;
const tokens: Record<Key, string> = { admin: '', sender: '', friend: '' };
const ids: Record<Key, string> = { admin: '', sender: '', friend: '' };

const DAY = 86_400_000;
let s3Server: { close: () => Promise<void> } | null = null;
let conversationId = '';

interface Uploaded {
  attachmentId: string;
  messageId: string;
  storageKey: string;
  thumbnailKey: string | null;
  sizeBytes: number;
}

const oldNormal: Uploaded[] = [];
let oldPinned: Uploaded | null = null;
let fresh: Uploaded | null = null;

async function uploadImage(token: string, shade: number) {
  const image = await sharp({
    create: {
      width: 320,
      height: 240,
      channels: 3,
      background: { r: shade, g: 80, b: 140 },
    },
  })
    .jpeg()
    .toBuffer();

  const presigned = await request(app)
    .post('/v1/uploads/presign')
    .set(auth(token))
    .send({ kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: image.length })
    .expect(201);
  const put = await fetch(presigned.body.data.url, {
    method: 'PUT',
    headers: { 'content-type': 'image/jpeg' },
    body: image,
  });
  expect(put.status).toBe(200);

  const completed = await request(app)
    .post(`/v1/uploads/${presigned.body.data.uploadId}/complete`)
    .set(auth(token))
    .send({})
    .expect(200);
  const attachmentId = completed.body.data.attachment.id as string;
  const row = await prisma.attachment.findUniqueOrThrow({ where: { id: attachmentId } });

  const sent = await request(app)
    .post(`/v1/conversations/${conversationId}/messages`)
    .set(auth(token))
    .send({
      clientId: crypto.randomUUID(),
      attachmentIds: [attachmentId],
      body: 'a photo',
    })
    .expect(201);

  return {
    attachmentId,
    messageId: sent.body.data.message.id as string,
    storageKey: row.storageKey,
    thumbnailKey: row.thumbnailKey,
    sizeBytes: Number(row.sizeBytes),
  };
}

async function cleanupTestRows() {
  const userIds = Object.values(ids).filter(Boolean);
  if (userIds.length > 0) {
    const uploads = await prisma.upload.findMany({
      where: { userId: { in: userIds } },
      select: { id: true },
    });
    const uploadIds = uploads.map((upload) => upload.id);
    if (uploadIds.length > 0) {
      await prisma.attachment.deleteMany({ where: { uploadId: { in: uploadIds } } });
      await prisma.upload.deleteMany({ where: { id: { in: uploadIds } } });
    }
    await prisma.moderationAction.deleteMany({ where: { actorId: { in: userIds } } });
    await prisma.conversation.deleteMany({
      where: { participants: { some: { userId: { in: userIds } } } },
    });
  }
  await prisma.user.deleteMany({
    where: { username: { in: Object.values(accounts).map((account) => account.username) } },
  });
}

describe('admin storage tools', () => {
  beforeAll(async () => {
    const server = new S3rver({
      port: s3Port,
      address: '127.0.0.1',
      silent: true,
      directory: mkdtempSync(path.join(tmpdir(), 'voidlink-storage-s3-')),
      configureBuckets: [{ name: bucket }],
      allowMismatchedSignatures: true,
    });
    await server.run();
    s3Server = server as unknown as { close: () => Promise<void> };

    await prisma.user.deleteMany({
      where: { username: { in: Object.values(accounts).map((account) => account.username) } },
    });

    for (const key of Object.keys(accounts) as Key[]) {
      const response = await request(app)
        .post('/v1/auth/register')
        .send(accounts[key])
        .expect(201);
      tokens[key] = response.body.data.accessToken;
      ids[key] = response.body.data.user.id;
    }
    await prisma.user.update({ where: { id: ids.admin }, data: { role: 'ADMIN' } });
    const login = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: accounts.admin.username, password: accounts.admin.password })
      .expect(200);
    tokens.admin = login.body.data.accessToken;
    // The uploaded rows and messages need a real session for the sender too,
    // which register already issued; the friend is only here for the conversation.

    const conversation = await request(app)
      .post('/v1/conversations')
      .set(auth(tokens.sender))
      .send({ type: 'DIRECT', participantId: ids.friend })
      .expect(201);
    conversationId = conversation.body.data.conversation.id;

    // Three old photos (40 days old) and one fresh photo (today).
    oldNormal.push(await uploadImage(tokens.sender, 20));
    oldNormal.push(await uploadImage(tokens.sender, 60));
    oldPinned = await uploadImage(tokens.sender, 100);
    fresh = await uploadImage(tokens.sender, 140);

    const oldDate = new Date(Date.now() - 40 * DAY);
    for (const item of oldNormal) {
      await prisma.attachment.update({
        where: { id: item.attachmentId },
        data: { createdAt: oldDate },
      });
    }
    await prisma.attachment.update({
      where: { id: oldPinned.attachmentId },
      data: { createdAt: oldDate },
    });
    await request(app)
      .post(`/v1/messages/${oldPinned.messageId}/pin`)
      .set(auth(tokens.sender))
      .send({ pinned: true })
      .expect(200);
  });

  afterAll(async () => {
    await cleanupTestRows();
    if (s3Server) await s3Server.close();
    await prisma.$disconnect();
  });

  it('refuses guests with 401 and non-admins with 403', async () => {
    await request(app).get('/v1/admin/storage').expect(401);
    await request(app).get('/v1/admin/storage').set(auth(tokens.sender)).expect(403);
    await request(app)
      .post('/v1/admin/storage/cleanup/preview')
      .set(auth(tokens.sender))
      .send({ olderThanDays: 30 })
      .expect(403);
    await request(app)
      .post('/v1/admin/storage/cleanup/preview')
      .send({ olderThanDays: 30 })
      .expect(401);
    await request(app)
      .post('/v1/admin/storage/cleanup')
      .set(auth(tokens.sender))
      .send({ olderThanDays: 30, confirm: true })
      .expect(403);
    await request(app)
      .post('/v1/admin/storage/cleanup')
      .send({ olderThanDays: 30, confirm: true })
      .expect(401);
  });

  it('reports totals, top accounts, largest files and disk use', async () => {
    const response = await request(app)
      .get('/v1/admin/storage')
      .set(auth(tokens.admin))
      .expect(200);
    const storage = response.body.data.storage;

    const expectedBytes =
      oldNormal.reduce((sum, item) => sum + item.sizeBytes, 0) +
      (oldPinned?.sizeBytes ?? 0) +
      (fresh?.sizeBytes ?? 0);
    expect(storage.total.bytes).toBeGreaterThanOrEqual(expectedBytes);
    expect(storage.total.attachments).toBeGreaterThanOrEqual(4);

    const senderRow = storage.users.find(
      (entry: { userId: string | null }) => entry.userId === ids.sender,
    );
    expect(senderRow).toBeTruthy();
    expect(senderRow.username).toBe(accounts.sender.username);
    expect(senderRow.fileCount).toBeGreaterThanOrEqual(4);
    expect(senderRow.bytes).toBeGreaterThanOrEqual(expectedBytes);

    const largestIds = storage.largest.map((file: { id: string }) => file.id);
    expect(largestIds).toContain(fresh?.attachmentId);
    const first = storage.largest.find(
      (file: { id: string }) => file.id === fresh?.attachmentId,
    );
    expect(first.kind).toBe('IMAGE');
    expect(first.owner.username).toBe(accounts.sender.username);
    expect(typeof first.createdAt).toBe('string');

    expect(storage.disk === null || typeof storage.disk.usedPercent === 'number').toBe(true);
    expect(storage.generatedAt).toEqual(expect.any(String));
  });

  it('turns a low-disk reading into ok:false at 85%', async () => {
    const low = await storageReport(new Date('2027-01-02T00:00:00.000Z'), () => ({
      totalBytes: 1000,
      freeBytes: 100,
    }));
    expect(low.disk).toMatchObject({
      ok: false,
      usedPercent: 90,
      warnAtPercent: 85,
      freeBytes: 100,
      usedBytes: 900,
      totalBytes: 1000,
    });

    const fine = await storageReport(new Date('2027-01-02T00:00:00.000Z'), () => ({
      totalBytes: 1000,
      freeBytes: 200,
    }));
    expect(fine.disk).toMatchObject({ ok: true, usedPercent: 80 });

    const unreadable = await storageReport(new Date('2027-01-02T00:00:00.000Z'), () => {
      throw new Error('statfs failed');
    });
    expect(unreadable.disk).toBeNull();
  });

  it('counts old media in a dry run without deleting anything', async () => {
    await request(app)
      .post('/v1/admin/storage/cleanup/preview')
      .set(auth(tokens.admin))
      .send({ olderThanDays: 0 })
      .expect(400);
    await request(app)
      .post('/v1/admin/storage/cleanup/preview')
      .set(auth(tokens.admin))
      .send({ olderThanDays: 5000 })
      .expect(400);

    const response = await request(app)
      .post('/v1/admin/storage/cleanup/preview')
      .set(auth(tokens.admin))
      .send({ olderThanDays: 30 })
      .expect(200);
    const preview = response.body.data.preview;
    expect(preview.olderThanDays).toBe(30);
    // The two old normal photos count; the pinned photo is kept.
    expect(preview.attachments).toBeGreaterThanOrEqual(2);
    expect(preview.bytes).toBeGreaterThanOrEqual(
      oldNormal.reduce((sum, item) => sum + item.sizeBytes, 0),
    );
    expect(Date.parse(preview.cutoff)).toBeLessThan(Date.now());

    // Nothing changed.
    for (const item of oldNormal) {
      const row = await prisma.attachment.findUniqueOrThrow({ where: { id: item.attachmentId } });
      expect(row.purgedAt).toBeNull();
      await headObject(item.storageKey);
    }
  });

  it('deletes only after a confirm, keeps pinned media, and logs the action', async () => {
    await request(app)
      .post('/v1/admin/storage/cleanup')
      .set(auth(tokens.admin))
      .send({ olderThanDays: 30 })
      .expect(400);
    await request(app)
      .post('/v1/admin/storage/cleanup')
      .set(auth(tokens.admin))
      .send({ olderThanDays: 30, confirm: false })
      .expect(400);
    await request(app)
      .post('/v1/admin/storage/cleanup')
      .set(auth(tokens.admin))
      .send({ olderThanDays: 30, confirm: 'yes' })
      .expect(400);

    // Still untouched after the refused calls.
    for (const item of oldNormal) {
      const row = await prisma.attachment.findUniqueOrThrow({ where: { id: item.attachmentId } });
      expect(row.purgedAt).toBeNull();
      await headObject(item.storageKey);
    }

    const expectedBytes = oldNormal.reduce((sum, item) => sum + item.sizeBytes, 0);
    const response = await request(app)
      .post('/v1/admin/storage/cleanup')
      .set(auth(tokens.admin))
      .send({ olderThanDays: 30, confirm: true })
      .expect(200);
    const result = response.body.data.result;
    expect(result.olderThanDays).toBe(30);
    expect(result.removed).toBeGreaterThanOrEqual(2);
    expect(result.bytes).toBeGreaterThanOrEqual(expectedBytes);
    expect(result.failures).toBe(0);
    expect(typeof result.remaining).toBe('number');

    // Old normal photos: objects gone, row kept as a tombstone.
    for (const item of oldNormal) {
      const row = await prisma.attachment.findUniqueOrThrow({ where: { id: item.attachmentId } });
      expect(row.purgedAt).not.toBeNull();
      await expect(headObject(item.storageKey)).rejects.toThrow();
      if (item.thumbnailKey) await expect(headObject(item.thumbnailKey)).rejects.toThrow();
      // The chat still has the message, now with no media URL.
      const messages = await request(app)
        .get(`/v1/conversations/${conversationId}/messages`)
        .set(auth(tokens.sender))
        .expect(200);
      const message = messages.body.data.messages.find(
        (entry: { id: string }) => entry.id === item.messageId,
      );
      expect(message.attachments[0].url).toBeNull();
    }

    // Pinned and fresh photos are untouched.
    if (oldPinned) {
      const pinnedRow = await prisma.attachment.findUniqueOrThrow({
        where: { id: oldPinned.attachmentId },
      });
      expect(pinnedRow.purgedAt).toBeNull();
      await headObject(oldPinned.storageKey);
    }
    if (fresh) {
      const freshRow = await prisma.attachment.findUniqueOrThrow({
        where: { id: fresh.attachmentId },
      });
      expect(freshRow.purgedAt).toBeNull();
      await headObject(fresh.storageKey);
    }

    const log = await prisma.moderationAction.findFirst({
      where: { actorId: ids.admin, action: 'DELETE_OLD_MEDIA' },
      orderBy: { createdAt: 'desc' },
    });
    expect(log).not.toBeNull();
    expect(log?.targetUserId).toBeNull();
    expect(log?.reason).toContain('30');
    const metadata = log?.metadata as {
      olderThanDays?: number;
      removed?: number;
      bytes?: number;
    };
    expect(metadata.olderThanDays).toBe(30);
    expect(metadata.removed).toBeGreaterThanOrEqual(2);
    expect(metadata.bytes).toBeGreaterThanOrEqual(expectedBytes);

    // The report no longer counts the purged photos.
    const report = await request(app)
      .get('/v1/admin/storage')
      .set(auth(tokens.admin))
      .expect(200);
    const purgedIds = new Set(oldNormal.map((item) => item.attachmentId));
    const largestIds = report.body.data.storage.largest.map((file: { id: string }) => file.id);
    for (const id of purgedIds) expect(largestIds).not.toContain(id);
    expect(largestIds).toContain(fresh?.attachmentId);

    // A second run finds nothing left to remove among the old normal photos
    // and does not touch the pinned photo.
    const again = await request(app)
      .post('/v1/admin/storage/cleanup')
      .set(auth(tokens.admin))
      .send({ olderThanDays: 30, confirm: true })
      .expect(200);
    expect(again.body.data.result.removed).toBe(0);
    expect(again.body.data.result.failures).toBe(0);
  });
});
