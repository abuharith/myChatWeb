import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { ConversationMediaItemDTO } from '@voidlink/shared';

// Shared media list for one chat: newest message first, no view-once, no
// purged rows, no tombstones, no messages hidden by the caller, participants only.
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

    // Rows that must never show up in the list.
    await addMedia(directId, A.id, 'IMAGE', { viewOnce: true, createdAt: new Date(base.getTime() + 5000) });
    await addMedia(directId, A.id, 'IMAGE', { purged: true, createdAt: new Date(base.getTime() + 6000) });
    await addMedia(directId, A.id, 'IMAGE', { deleted: true, createdAt: new Date(base.getTime() + 7000) });
    hidden = await addMedia(directId, B.id, 'IMAGE', { createdAt: new Date(base.getTime() + 8000) });
    await prisma.messageHide.create({ data: { messageId: hidden.message.id, userId: A.id } });
  }, 60_000);

  afterAll(async () => {
    const people = [A, B, C].filter(Boolean);
    const ids = people.map((p) => p.id);
    await prisma.conversation.deleteMany({ where: { id: { in: [directId, otherId] } } });
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it('lists photos, videos and voice notes newest first and leaves out the rest', async () => {
    const response = await request(app)
      .get(`/v1/conversations/${directId}/media`)
      .set(auth(A.token))
      .expect(200);
    const media = response.body.data.media as ConversationMediaItemDTO[];

    // `hidden` is hidden for A only; the view-once, purged and tombstoned rows are gone.
    expect(media.map((item) => item.id)).toEqual([voice.attachment.id, video.attachment.id, photo.attachment.id]);
    for (const item of media) {
      expect(item.url).toMatch(/^\/v1\/media\//);
      expect(item.viewOnce).toBe(false);
      expect(item.messageId).toBeTruthy();
      expect(Date.parse(item.createdAt)).toBeGreaterThan(0);
    }
    expect(media[0]!.kind).toBe('VOICE');
    expect(media[1]!.thumbnailUrl).toMatch(/^\/v1\/media\//);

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
