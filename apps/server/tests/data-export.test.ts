import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';

const s3Port = 4572;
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
const { exportDownloadUrl } = await import('../src/lib/media-signing');
const { requestExport } = await import('../src/services/export.service');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const accounts = {
  dana: {
    username: `exp_d_${suffix}`,
    displayName: 'Dana Export',
    email: `exp_d_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
  evan: {
    username: `exp_e_${suffix}`,
    displayName: 'Evan Export',
    email: `exp_e_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
  finn: {
    username: `exp_f_${suffix}`,
    displayName: 'Finn Export',
    email: `exp_f_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
  gina: {
    username: `exp_g_${suffix}`,
    displayName: 'Gina Export',
    email: `exp_g_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
};

type Key = keyof typeof accounts;
const tokens: Record<Key, string> = { dana: '', evan: '', finn: '', gina: '' };
const ids: Record<Key, string> = { dana: '', evan: '', finn: '', gina: '' };

let s3Server: { close: () => Promise<void> } | null = null;
let danaEvanChat = '';
let danaFinnChat = '';
let imageAttachmentId = '';
let imageSizeBytes = 0;
let imageMessageId = '';
let danaExportUrl = '';

/** Reads stored and deflated entries from a zip written by our zip writer. */
function readZip(buffer: Buffer): Record<string, Buffer> {
  const files: Record<string, Buffer> = {};
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
    const start = offset + 30 + nameLength + extraLength;
    const body = buffer.subarray(start, start + compressedSize);
    files[name] = method === 8 ? inflateRawSync(body) : Buffer.from(body);
    offset = start + compressedSize;
  }
  return files;
}

const binaryParser = (res: NodeJS.ReadableStream, callback: (error: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer | string) => chunks.push(Buffer.from(chunk)));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
};

async function download(url: string) {
  const response = await request(app)
    .get(url)
    .buffer(true)
    .parse(binaryParser as never)
    .expect(200);
  return { response, body: response.body as Buffer };
}

async function sendMessage(token: string, conversationId: string, text: string): Promise<string> {
  const response = await request(app)
    .post(`/v1/conversations/${conversationId}/messages`)
    .set(auth(token))
    .send({ clientId: crypto.randomUUID(), type: 'TEXT', body: text })
    .expect(201);
  return response.body.data.message.id as string;
}

describe('data export (WP-F F6)', () => {
  beforeAll(async () => {
    const server = new S3rver({
      port: s3Port,
      address: '127.0.0.1',
      silent: true,
      directory: mkdtempSync(path.join(tmpdir(), 'voidlink-export-s3-')),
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

    const direct = await request(app)
      .post('/v1/conversations')
      .set(auth(tokens.dana))
      .send({ type: 'DIRECT', participantId: ids.evan })
      .expect(201);
    danaEvanChat = direct.body.data.conversation.id as string;

    const other = await request(app)
      .post('/v1/conversations')
      .set(auth(tokens.dana))
      .send({ type: 'DIRECT', participantId: ids.finn })
      .expect(201);
    danaFinnChat = other.body.data.conversation.id as string;

    await sendMessage(tokens.evan, danaEvanChat, 'visible from evan');
    const hiddenId = await sendMessage(tokens.evan, danaEvanChat, 'hidden from evan');
    const goneId = await sendMessage(tokens.evan, danaEvanChat, 'gone for all');
    await sendMessage(tokens.dana, danaEvanChat, 'hello from dana');
    await sendMessage(tokens.finn, danaFinnChat, 'secret with finn');

    // Dana hides one message for herself; Evan deletes one for everyone.
    await request(app)
      .delete(`/v1/messages/${hiddenId}`)
      .set(auth(tokens.dana))
      .send({ scope: 'me' })
      .expect(200);
    await request(app)
      .delete(`/v1/messages/${goneId}`)
      .set(auth(tokens.evan))
      .send({ scope: 'everyone' })
      .expect(200);

    // One photo sent by Dana, so the export has a media entry.
    const image = await sharp({
      create: { width: 96, height: 64, channels: 3, background: { r: 40, g: 90, b: 150 } },
    })
      .jpeg()
      .toBuffer();
    const presigned = await request(app)
      .post('/v1/uploads/presign')
      .set(auth(tokens.dana))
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
      .set(auth(tokens.dana))
      .send({})
      .expect(200);
    imageAttachmentId = completed.body.data.attachment.id as string;
    const attachmentRow = await prisma.attachment.findUniqueOrThrow({
      where: { id: imageAttachmentId },
    });
    imageSizeBytes = Number(attachmentRow.sizeBytes);

    const sent = await request(app)
      .post(`/v1/conversations/${danaEvanChat}/messages`)
      .set(auth(tokens.dana))
      .send({
        clientId: crypto.randomUUID(),
        attachmentIds: [imageAttachmentId],
        body: 'a photo',
      })
      .expect(201);
    imageMessageId = sent.body.data.message.id as string;
  });

  afterAll(async () => {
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
      await prisma.conversation.deleteMany({
        where: { participants: { some: { userId: { in: userIds } } } },
      });
    }
    await prisma.user.deleteMany({
      where: { username: { in: Object.values(accounts).map((account) => account.username) } },
    });
    if (s3Server) await s3Server.close();
    await prisma.$disconnect();
  });

  it('needs a signed-in account and a valid link token', async () => {
    await request(app).post('/v1/users/me/export').expect(401);
    await request(app).get(`/v1/exports/${ids.dana}`).expect(401);
    await request(app).get(`/v1/exports/${ids.dana}?token=not-a-token`).expect(401);
    // A real token for another account cannot open this path.
    const other = await request(app)
      .post('/v1/users/me/export')
      .set(auth(tokens.evan))
      .expect(201);
    const token = new URL(other.body.data.url, 'http://example.test').searchParams.get('token');
    expect(token).toBeTruthy();
    await request(app).get(`/v1/exports/${ids.dana}?token=${token}`).expect(401);
    // A link whose time has passed is refused even though the signature fits.
    const expired = exportDownloadUrl(ids.dana, -5);
    await request(app).get(expired.url).expect(401);
  });

  it('builds one zip with the profile, chats and media list', async () => {
    const created = await request(app)
      .post('/v1/users/me/export')
      .set(auth(tokens.dana))
      .expect(201);
    const data = created.body.data;
    expect(data.url).toMatch(new RegExp(`^/v1/exports/${ids.dana}\\?token=`));
    expect(data.fileName).toMatch(/^voidlink-export-\d{4}-\d{2}-\d{2}\.zip$/);
    expect(data.sizeBytes).toBeGreaterThan(0);
    const ttl = Date.parse(data.expiresAt) - Date.now();
    expect(ttl).toBeGreaterThan(59 * 60 * 1000);
    expect(ttl).toBeLessThanOrEqual(60 * 60 * 1000);
    danaExportUrl = data.url;

    const { response, body } = await download(danaExportUrl);
    expect(response.headers['content-type']).toContain('application/zip');
    expect(response.headers['content-disposition']).toBe(
      `attachment; filename="${data.fileName}"`,
    );
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(body.length).toBe(data.sizeBytes);

    const files = readZip(body);
    expect(Object.keys(files).sort()).toEqual([
      'README.txt',
      'chats.json',
      'media.json',
      'profile.json',
    ]);
    expect(files['README.txt']!.toString('utf8')).toContain('NOT included');

    const profile = JSON.parse(files['profile.json']!.toString('utf8'));
    expect(profile.account.username).toBe(accounts.dana.username);
    expect(profile.account.displayName).toBe(accounts.dana.displayName);
    expect(profile.account).not.toHaveProperty('passwordHash');
    expect(profile.account).not.toHaveProperty('recoveryCodeHash');
    expect(profile.account).not.toHaveProperty('tokenVersion');
    expect(profile.settings).toMatchObject({ readReceipts: true, whoCanCall: 'CONTACTS' });

    const chats = JSON.parse(files['chats.json']!.toString('utf8')).chats as Array<{
      id: string;
      participants: Array<{ username: string }>;
      messages: Array<{
        body: string | null;
        sender: { username: string } | null;
        attachments: Array<{ kind: string; sizeBytes: number }>;
      }>;
    }>;
    const withEvan = chats.find((chat) => chat.id === danaEvanChat);
    expect(withEvan).toBeTruthy();
    expect(withEvan!.participants.map((person) => person.username).sort()).toEqual(
      [accounts.dana.username, accounts.evan.username].sort(),
    );
    const bodies = withEvan!.messages.map((message) => message.body);
    expect(bodies).toContain('visible from evan');
    expect(bodies).toContain('hello from dana');
    expect(bodies).toContain('a photo');
    expect(bodies).not.toContain('hidden from evan');
    expect(bodies).not.toContain('gone for all');
    // Messages are in chat order: the first Evan message comes before Dana's.
    expect(bodies.indexOf('visible from evan')).toBeLessThan(bodies.indexOf('hello from dana'));
    const photo = withEvan!.messages.find((message) => message.body === 'a photo');
    expect(photo?.sender?.username).toBe(accounts.dana.username);
    expect(photo?.attachments).toEqual([{ kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: imageSizeBytes }]);

    const withFinn = chats.find((chat) => chat.id === danaFinnChat);
    expect(withFinn?.messages.map((message) => message.body)).toContain('secret with finn');

    const media = JSON.parse(files['media.json']!.toString('utf8'));
    expect(media.note).toContain('not in this zip');
    const photoEntry = media.media.find(
      (entry: { id: string }) => entry.id === imageAttachmentId,
    );
    expect(photoEntry).toMatchObject({
      conversationId: danaEvanChat,
      messageId: imageMessageId,
      kind: 'IMAGE',
      mimeType: 'image/jpeg',
      sizeBytes: imageSizeBytes,
      viewOnce: false,
    });
  });

  it('exports only the caller chats and leaves another account data out', async () => {
    const created = await request(app)
      .post('/v1/users/me/export')
      .set(auth(tokens.evan))
      .expect(201);
    const { body } = await download(created.body.data.url);
    const files = readZip(body);
    const chats = JSON.parse(files['chats.json']!.toString('utf8')).chats as Array<{
      id: string;
      messages: Array<{ body: string | null }>;
    }>;
    expect(chats.map((chat) => chat.id)).toEqual([danaEvanChat]);
    const allBodies = chats.flatMap((chat) => chat.messages.map((message) => message.body));
    expect(allBodies).toContain('visible from evan');
    expect(allBodies).toContain('hello from dana');
    expect(allBodies).not.toContain('secret with finn');
    // Evan deleted one message for everyone, so it is not in his own export either.
    expect(allBodies).not.toContain('gone for all');
  });

  it('makes one export at a time per account', async () => {
    const first = requestExport(ids.dana);
    const second = requestExport(ids.dana);
    await expect(second).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    const done = await first;
    expect(done.url).toContain(`/v1/exports/${ids.dana}?token=`);
  });

  it('answers 404 when the export file is gone but the link token is still valid', async () => {
    const link = exportDownloadUrl(ids.finn);
    await request(app).get(link.url).expect(404);
  });

  it('limits exports to 5 per hour per account', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await request(app)
        .post('/v1/users/me/export')
        .set(auth(tokens.gina))
        .expect(201);
    }
    const limited = await request(app)
      .post('/v1/users/me/export')
      .set(auth(tokens.gina))
      .expect(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
  }, 30_000);
});
