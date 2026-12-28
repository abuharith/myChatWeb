import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { ConversationMediaItemDTO, ConversationMediaPage } from '@voidlink/shared';

// Shared media list for one chat: newest message first, with files and view-once
// rows but no purged rows, no tombstones, no messages hidden by the caller,
// participants only, and cursor paging below the newest 60 items.
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

type Person = { token: string; id: string; username: string };

async function person(label: string): Promise<Person> {
  const username = `cmedia_${label}_${suffix}`;
  const response = await request(app)
    .post('/v1/auth/register')
    .send({
      username,
      displayName: `Media ${label.toUpperCase()}`,
      email: `${username}@voidlink.test`,
      password: 'voidlink-test-pass',
    })
    .expect(201);
  return { token: response.body.data.accessToken, id: response.body.data.user.id, username };
}

let A: Person;
let B: Person;
let C: Person;
let directId = '';
let otherId = '';
let pagingId = '';
const pagingItems: Array<Awaited<ReturnType<typeof addMedia>>> = [];

const MIME: Record<string, string> = {
  IMAGE: 'image/jpeg',
  VIDEO: 'video/mp4',
  VOICE: 'audio/webm',
  FILE: 'application/pdf',
};

interface MediaOptions {
  createdAt?: Date;
  viewOnce?: boolean;
  purged?: boolean;
  deleted?: boolean;
}

async function addMedia(
  conversationId: string,
  senderId: string,
  kind: 'IMAGE' | 'VIDEO' | 'VOICE' | 'FILE',
  options: MediaOptions = {},
) {
  const message = await prisma.message.create({
    data: {
      conversationId,
      senderId,
      clientId: crypto.randomUUID(),
      type: kind,
      body: null,
      ...(options.createdAt ? { createdAt: options.createdAt } : {}),
      ...(options.viewOnce ? { viewOnce: true } : {}),
      ...(options.deleted ? { deletedForEveryone: true } : {}),
      attachments: {
        create: {
          kind,
          storageKey: `uploads/${senderId}/${crypto.randomUUID()}`,
          mimeType: MIME[kind]!,
          sizeBytes: BigInt(1024),
          viewOnce: options.viewOnce ?? false,
          purgedAt: options.purged ? new Date() : null,
          thumbnailKey: kind === 'VIDEO' ? `thumbnails/${crypto.randomUUID()}.jpg` : null,
        },
      },
    },
    include: { attachments: true },
  });
  return { message, attachment: message.attachments[0]! };
}

describe('conversation shared media', () => {
  let photo: Awaited<ReturnType<typeof addMedia>>;
  let video: Awaited<ReturnType<typeof addMedia>>;
  let voice: Awaited<ReturnType<typeof addMedia>>;
  let file: Awaited<ReturnType<typeof addMedia>>;
  let hidden: Awaited<ReturnType<typeof addMedia>>;
  let viewOnce: Awaited<ReturnType<typeof addMedia>>;

  beforeAll(async () => {
    A = await person('a');
    B = await person('b');
    C = await person('c');

    const direct = await request(app)
      .post('/v1/conversations')
      .set(auth(A.token))
      .send({ type: 'DIRECT', participantId: B.id })
      .expect(201);
    directId = direct.body.data.conversation.id as string;

    const other = await request(app)
      .post('/v1/conversations')
      .set(auth(A.token))
      .send({ type: 'DIRECT', participantId: C.id })
      .expect(201);
    otherId = other.body.data.conversation.id as string;

    const base = new Date('2026-12-18T10:00:00.000Z');
    photo = await addMedia(directId, B.id, 'IMAGE', { createdAt: new Date(base.getTime() + 1000) });
    video = await addMedia(directId, A.id, 'VIDEO', { createdAt: new Date(base.getTime() + 2000) });
    voice = await addMedia(directId, A.id, 'VOICE', { createdAt: new Date(base.getTime() + 3000) });
    file = await addMedia(directId, A.id, 'FILE', { createdAt: new Date(base.getTime() + 4000) });

    // View-once is listed (without a URL); these rows must never show up.
    viewOnce = await addMedia(directId, A.id, 'IMAGE', {
      viewOnce: true,
      createdAt: new Date(base.getTime() + 5000),
    });
    await addMedia(directId, A.id, 'IMAGE', { purged: true, createdAt: new Date(base.getTime() + 6000) });
    await addMedia(directId, A.id, 'IMAGE', { deleted: true, createdAt: new Date(base.getTime() + 7000) });
    hidden = await addMedia(directId, B.id, 'IMAGE', { createdAt: new Date(base.getTime() + 8000) });
    await prisma.messageHide.create({ data: { messageId: hidden.message.id, userId: A.id } });

    const paged = await request(app)
      .post('/v1/conversations')
      .set(auth(A.token))
      .send({ type: 'GROUP', title: `Media paging ${suffix}`, memberIds: [C.id] })
      .expect(201);
    pagingId = paged.body.data.conversation.id as string;
    const pageBase = new Date('2026-11-01T10:00:00.000Z');
    for (let index = 0; index < 65; index += 1) {
      pagingItems.push(
        await addMedia(pagingId, A.id, index === 1 ? 'FILE' : 'IMAGE', {
          createdAt: new Date(pageBase.getTime() + index * 1000),
          viewOnce: index === 0,
        }),
      );
    }
  }, 60_000);

  afterAll(async () => {
    const people = [A, B, C].filter(Boolean);
    const ids = people.map((p) => p.id);
    await prisma.conversation.deleteMany({ where: { id: { in: [directId, otherId, pagingId] } } });
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it('lists photos, videos, voice notes, files and view-once newest first and leaves out the rest', async () => {
    const response = await request(app)
      .get(`/v1/conversations/${directId}/media`)
      .set(auth(A.token))
      .expect(200);
    const page = response.body.data as ConversationMediaPage;
    const media = page.media;

    // `hidden` is hidden for A only; the purged and tombstoned rows are gone.
    expect(media.map((item) => item.id)).toEqual([
      viewOnce.attachment.id,
      file.attachment.id,
      voice.attachment.id,
      video.attachment.id,
      photo.attachment.id,
    ]);
    expect(page.hasMore).toBe(false);
    expect(page.nextCursor).toBeNull();
    expect(media[0]).toMatchObject({
      viewOnce: true,
      url: null,
      thumbnailUrl: null,
      openedAt: null,
    });
    for (const item of media.slice(1)) {
      expect(item.url).toMatch(/^\/v1\/media\//);
      expect(item.viewOnce).toBe(false);
    }
    for (const row of media) {
      expect(row.messageId).toBeTruthy();
      expect(Date.parse(row.createdAt)).toBeGreaterThan(0);
    }
    expect(media[1]).toMatchObject({ kind: 'FILE', mimeType: 'application/pdf', viewOnce: false });
    expect(media[1]!.url).toMatch(/^\/v1\/media\//);
    expect(media[2]!.kind).toBe('VOICE');
    expect(media[3]!.thumbnailUrl).toMatch(/^\/v1\/media\//);

    // B does not hide `hidden`, so it is in B's list, newest first.
    const forB = await request(app)
      .get(`/v1/conversations/${directId}/media`)
      .set(auth(B.token))
      .expect(200);
    expect((forB.body.data.media as ConversationMediaItemDTO[])[0]?.id).toBe(hidden.attachment.id);
  });

  it('filters by kind and refuses an unknown kind', async () => {
    const images = await request(app)
      .get(`/v1/conversations/${directId}/media?kind=image`)
      .set(auth(B.token))
      .expect(200);
    expect((images.body.data.media as ConversationMediaItemDTO[]).map((item) => item.id)).toEqual([
      hidden.attachment.id,
      viewOnce.attachment.id,
      photo.attachment.id,
    ]);

    const files = await request(app)
      .get(`/v1/conversations/${directId}/media?kind=file`)
      .set(auth(A.token))
      .expect(200);
    expect((files.body.data.media as ConversationMediaItemDTO[]).map((item) => item.id)).toEqual([
      file.attachment.id,
    ]);

    const bogus = await request(app)
      .get(`/v1/conversations/${directId}/media?kind=sticker`)
      .set(auth(A.token))
      .expect(400);
    expect(bogus.body.error.code).toBe('BAD_REQUEST');
  });

  it('pages older media with an opaque cursor and keeps view-once on the older page', async () => {
    const first = await request(app)
      .get(`/v1/conversations/${pagingId}/media`)
      .set(auth(A.token))
      .expect(200);
    const page1 = first.body.data as ConversationMediaPage;
    expect(page1.media).toHaveLength(60);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toEqual(expect.any(String));
    expect(page1.media[0]!.id).toBe(pagingItems[64]!.attachment.id);
    expect(page1.media[59]!.id).toBe(pagingItems[5]!.attachment.id);

    const second = await request(app)
      .get(`/v1/conversations/${pagingId}/media?cursor=${encodeURIComponent(page1.nextCursor!)}`)
      .set(auth(A.token))
      .expect(200);
    const page2 = second.body.data as ConversationMediaPage;
    expect(page2.media.map((item) => item.id)).toEqual(
      [4, 3, 2, 1, 0].map((index) => pagingItems[index]!.attachment.id),
    );
    expect(page2.hasMore).toBe(false);
    expect(page2.nextCursor).toBeNull();
    expect(page2.media[3]).toMatchObject({ kind: 'FILE', mimeType: 'application/pdf' });
    expect(page2.media[3]!.url).toMatch(/^\/v1\/media\//);
    expect(page2.media.at(-1)).toMatchObject({
      viewOnce: true,
      url: null,
      thumbnailUrl: null,
      openedAt: null,
    });

    const combined = [...page1.media, ...page2.media].map((item) => item.id);
    expect(new Set(combined).size).toBe(65);
  });

  it('honours a smaller limit and refuses bad paging input', async () => {
    const first = await request(app)
      .get(`/v1/conversations/${pagingId}/media?kind=image&limit=2`)
      .set(auth(A.token))
      .expect(200);
    const page1 = first.body.data as ConversationMediaPage;
    expect(page1.media.map((item) => item.id)).toEqual([
      pagingItems[64]!.attachment.id,
      pagingItems[63]!.attachment.id,
    ]);
    expect(page1.hasMore).toBe(true);

    const second = await request(app)
      .get(
        `/v1/conversations/${pagingId}/media?kind=image&limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`,
      )
      .set(auth(A.token))
      .expect(200);
    const page2 = second.body.data as ConversationMediaPage;
    expect(page2.media.map((item) => item.id)).toEqual([
      pagingItems[62]!.attachment.id,
      pagingItems[61]!.attachment.id,
    ]);

    for (const query of ['cursor=not-a-cursor', 'limit=0', 'limit=61', 'limit=abc']) {
      const bad = await request(app)
        .get(`/v1/conversations/${pagingId}/media?${query}`)
        .set(auth(A.token))
        .expect(400);
      expect(bad.body.error.code).toBe('BAD_REQUEST');
    }
  });

  it('allows only participants and requires a session', async () => {
    await request(app).get(`/v1/conversations/${directId}/media`).expect(401);
    await request(app)
      .get(`/v1/conversations/${directId}/media`)
      .set(auth(C.token))
      .expect(404);
    await request(app)
      .get('/v1/conversations/no-such-chat/media')
      .set(auth(A.token))
      .expect(404);
  });
});
