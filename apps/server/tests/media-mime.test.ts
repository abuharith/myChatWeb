import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

// Presigning needs storage credentials; no request leaves the process.
process.env.S3_ENDPOINT = 'http://127.0.0.1:4569';
process.env.S3_ACCESS_KEY_ID = 'S3RVER';
process.env.S3_SECRET_ACCESS_KEY = 'S3RVER';

const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const user = {
  username: `mime_${suffix}`,
  displayName: 'Mime Tester',
  email: `mime_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};

let token = '';
let userId = '';

describe('upload MIME types with codec parameters', () => {
  beforeEach(async () => {
    if (token) return;
    await prisma.user.deleteMany({ where: { username: user.username } });
    const registered = await request(app).post('/v1/auth/register').send(user).expect(201);
    token = registered.body.data.accessToken;
    userId = registered.body.data.user.id;
  });

  afterAll(async () => {
    await prisma.upload.deleteMany({ where: { userId } });
    await prisma.user.deleteMany({ where: { username: user.username } });
    await prisma.$disconnect();
  });

  it('accepts the voice type a browser records and stores the base type', async () => {
    const response = await request(app)
      .post('/v1/uploads/presign')
      .set(auth(token))
      .send({ kind: 'VOICE', mimeType: 'audio/webm;codecs=opus', sizeBytes: 2048 })
      .expect(201);

    expect(response.body.data.key).toMatch(/\.weba$/);
    expect(response.body.data.headers['content-type']).toBe('audio/webm');
    const row = await prisma.upload.findUniqueOrThrow({
      where: { id: response.body.data.uploadId },
      select: { mimeType: true },
    });
    expect(row.mimeType).toBe('audio/webm');
  });

  it('still refuses a type outside the allow-list', async () => {
    const rejected = await request(app)
      .post('/v1/uploads/presign')
      .set(auth(token))
      .send({ kind: 'VOICE', mimeType: 'application/x-msdownload', sizeBytes: 2048 })
      .expect(400);
    expect(rejected.body.error.message).toContain('Unsupported voice type');
  });
});
