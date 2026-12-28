import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Stories run against a real app, database and object store: an expired story
// must lose its bytes, not just its row.
const s3Port = 4570;
const bucket = 'voidlink-media';

process.env.NODE_ENV = 'test';
process.env.S3_ENDPOINT = `http://127.0.0.1:${s3Port}`;
process.env.S3_REGION = 'us-east-1';
process.env.S3_ACCESS_KEY_ID = 'S3RVER';
process.env.S3_SECRET_ACCESS_KEY = 'S3RVER';
process.env.S3_BUCKET = bucket;

const { default: S3rver } = await import('@20minutes/s3rver');
const { default: request } = await import('supertest');
const sharp = (await import('sharp')).default;
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');
const { headObject } = await import('../src/lib/storage');
const { sweepStories } = await import('../src/services/story-lifecycle.service');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const author = {
  username: `story_a_${suffix}`,
  displayName: 'Story Ashka',
  email: `story_a_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const friend = {
  username: `story_b_${suffix}`,
  displayName: 'Story Rune',
  email: `story_b_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const stranger = {
  username: `story_c_${suffix}`,
  displayName: 'Story Vane',
  email: `story_c_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};

let s3Server: { close: () => Promise<void> } | null = null;
let authorToken = '';
let friendToken = '';
let strangerToken = '';
let authorId = '';
let friendId = '';
let imageBuffer: Buffer;

async function upload(token: string): Promise<{ uploadId: string; attachmentId: string }> {
  const presigned = await request(app)
    .post('/v1/uploads/presign')
    .set(auth(token))
    .send({ kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: imageBuffer.length })
    .expect(201);
  const put = await fetch(presigned.body.data.url, {
    method: 'PUT',
    headers: { 'content-type': 'image/jpeg' },
    body: imageBuffer,
  });
  expect(put.status).toBe(200);
  const completed = await request(app)
    .post(`/v1/uploads/${presigned.body.data.uploadId}/complete`)
    .set(auth(token))
    .send({})
    .expect(200);
  return {
    uploadId: presigned.body.data.uploadId,
    attachmentId: completed.body.data.attachment.id,
  };
}

async function postStory(
  token: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await request(app)
    .post('/v1/stories')
    .set(auth(token))
    .send(body)
    .expect(201);
  return response.body.data;
}

describe('stories', () => {
  beforeAll(async () => {
    const server = new S3rver({
      port: s3Port,
      address: '127.0.0.1',
      silent: true,
      directory: mkdtempSync(path.join(tmpdir(), 'voidlink-story-s3-')),
      configureBuckets: [{ name: bucket }],
      allowMismatchedSignatures: true,
    });
    await server.run();
    s3Server = server as unknown as { close: () => Promise<void> };

    await prisma.user.deleteMany({
      where: { username: { in: [author.username, friend.username, stranger.username] } },
    });

    const a = await request(app).post('/v1/auth/register').send(author).expect(201);
    const b = await request(app).post('/v1/auth/register').send(friend).expect(201);
    const c = await request(app).post('/v1/auth/register').send(stranger).expect(201);
    authorToken = a.body.data.accessToken;
    friendToken = b.body.data.accessToken;
    strangerToken = c.body.data.accessToken;
    authorId = a.body.data.user.id;
    friendId = b.body.data.user.id;

    // The author lists the friend as a contact; that is what CONTACTS means.
    await prisma.contact.create({ data: { ownerId: authorId, contactId: friendId } });

    imageBuffer = await sharp({
      create: {
        width: 240,
        height: 320,
        channels: 3,
        background: { r: 30, g: 140, b: 110 },
      },
    })
      .jpeg()
      .toBuffer();
  }, 60_000);

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { username: { in: [author.username, friend.username, stranger.username] } },
    });
    await prisma.$disconnect();
    if (s3Server) await s3Server.close();
  });

  it('posts a photo story and shows it to the author’s contacts only', async () => {
    const { uploadId } = await upload(authorToken);
    const story = await postStory(authorToken, {
      kind: 'IMAGE',
      uploadId,
      caption: 'First light',
    });

    expect(story.kind).toBe('IMAGE');
    expect(story.caption).toBe('First light');
    expect(story.visibility).toBe('CONTACTS');
    expect(story.mediaUrl).toContain('/v1/media/');
    expect(story.author).toMatchObject({ id: authorId, displayName: author.displayName });

    const friendFeed = await request(app)
      .get('/v1/stories')
      .set(auth(friendToken))
      .expect(200);
    const group = friendFeed.body.data.groups.find(
      (entry: { author: { id: string } }) => entry.author.id === authorId,
    );
    expect(group).toBeTruthy();
    expect(group.stories.map((entry: { id: string }) => entry.id)).toContain(story.id);

    const strangerFeed = await request(app)
      .get('/v1/stories')
      .set(auth(strangerToken))
      .expect(200);
    expect(strangerFeed.body.data.groups).toEqual([]);

    // The signed URL serves the object straight through the API.
    await request(app)
      .get(story.mediaUrl as string)
      .expect(200);
  });

  it('counts a view once and lists the viewer for the author', async () => {
    const { uploadId } = await upload(authorToken);
    const story = await postStory(authorToken, {
      kind: 'IMAGE',
      uploadId,
      visibility: 'CONTACTS',
    });

    const first = await request(app)
      .post(`/v1/stories/${story.id}/view`)
      .set(auth(friendToken))
      .expect(200);
    expect(first.body.data.viewCount).toBe(1);

    // A second look updates the same row instead of inflating the count.
    const second = await request(app)
      .post(`/v1/stories/${story.id}/view`)
      .set(auth(friendToken))
      .expect(200);
    expect(second.body.data.viewCount).toBe(1);

    await request(app)
      .post(`/v1/stories/${story.id}/view`)
      .set(auth(strangerToken))
      .expect(403);

    const views = await request(app)
      .get(`/v1/stories/${story.id}/views`)
      .set(auth(authorToken))
      .expect(200);
    expect(views.body.data.viewCount).toBe(1);
    expect(views.body.data.views[0].user.id).toBe(friendId);

    await request(app)
      .get(`/v1/stories/${story.id}/views`)
      .set(auth(friendToken))
      .expect(403);
  });

  it('keeps close-circle and only-me stories away from ordinary contacts', async () => {
    const { uploadId } = await upload(authorToken);
    const closeStory = await postStory(authorToken, {
      kind: 'IMAGE',
      uploadId,
      visibility: 'CLOSE_CIRCLE',
    });

    const hidden = await request(app).get('/v1/stories').set(auth(friendToken)).expect(200);
    const hiddenIds = hidden.body.data.groups.flatMap(
      (group: { stories: Array<{ id: string }> }) => group.stories.map((entry) => entry.id),
    );
    expect(hiddenIds).not.toContain(closeStory.id);

    // Marking the contact as a favourite is what admits them to the circle.
    await prisma.contact.updateMany({
      where: { ownerId: authorId, contactId: friendId },
      data: { isFavorite: true },
    });

    const visible = await request(app)
      .get('/v1/stories')
      .set(auth(friendToken))
      .expect(200);
    const visibleIds = visible.body.data.groups.flatMap(
      (group: { stories: Array<{ id: string }> }) => group.stories.map((entry) => entry.id),
    );
    expect(visibleIds).toContain(closeStory.id);

    const onlyMe = await postStory(authorToken, {
      kind: 'TEXT',
      caption: 'A secret',
      visibility: 'ONLY_ME',
    });

    const friendAfter = await request(app)
      .get('/v1/stories')
      .set(auth(friendToken))
      .expect(200);
    const friendIds = friendAfter.body.data.groups.flatMap(
      (group: { stories: Array<{ id: string }> }) => group.stories.map((entry) => entry.id),
    );
    expect(friendIds).not.toContain(onlyMe.id);

    const own = await request(app).get('/v1/stories').set(auth(authorToken)).expect(200);
    const ownIds = own.body.data.groups.flatMap(
      (group: { stories: Array<{ id: string }> }) => group.stories.map((entry) => entry.id),
    );
    expect(ownIds).toContain(onlyMe.id);
  });

  it('expires a story after 24 hours, purges its media and stops serving it', async () => {
    const { uploadId } = await upload(authorToken);
    const story = await postStory(authorToken, {
      kind: 'IMAGE',
      uploadId,
      visibility: 'CONTACTS',
    });

    const row = await prisma.story.findUniqueOrThrow({ where: { id: story.id as string } });
    expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now() + 23 * 60 * 60 * 1000);
    const storageKey = row.storageKey!;
    await expect(headObject(storageKey)).resolves.toBeTruthy();

    // Move the clock past the fuse; the sweep must remove bytes before the row.
    await prisma.story.update({
      where: { id: row.id },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });

    const sweep = await sweepStories();
    expect(sweep.failures).toBe(0);
    expect(sweep.storiesExpired).toBeGreaterThanOrEqual(1);

    const expired = await prisma.story.findUniqueOrThrow({ where: { id: row.id } });
    expect(expired.deletedAt).toBeInstanceOf(Date);
    await expect(headObject(storageKey)).rejects.toBeTruthy();
    await request(app)
      .get(story.mediaUrl as string)
      .expect(404);

    const feed = await request(app).get('/v1/stories').set(auth(friendToken)).expect(200);
    const ids = feed.body.data.groups.flatMap((group: { stories: Array<{ id: string }> }) =>
      group.stories.map((entry) => entry.id),
    );
    expect(ids).not.toContain(row.id);

    // A second pass has nothing left to claim.
    const again = await sweepStories();
    expect(again.storiesExpired).toBe(0);
  });
});
