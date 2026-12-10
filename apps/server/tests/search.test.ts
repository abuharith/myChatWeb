import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { SEARCH_HIGHLIGHT } from '@voidlink/shared';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const userA = {
  username: `search_a_${suffix}`,
  displayName: 'Search Ashka',
  email: `search_a_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userB = {
  username: `search_b_${suffix}`,
  displayName: 'Search Rune',
  email: `search_b_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};
const userC = {
  username: `search_c_${suffix}`,
  displayName: 'Search Vex',
  email: `search_c_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
};

let tokenA = '';
let tokenB = '';
let tokenC = '';
let userAId = '';
let userBId = '';
let userCId = '';
let convAB = '';
let convAC = '';

/** Bodies used by the filter assertions, so a leak is visible by name. */
const hiddenBody = 'monolith hidden from me';
const deletedBody = 'monolith deleted for everyone';
const viewOnceBody = 'monolith view once';
const expiredBody = 'monolith expired already';
const encryptedBody = 'monolith ciphertext';
const arabicBody = 'نص عربي عن المونوليث';
const cyrillicBody = 'Привет из Москвы';
const accentedBody = 'un café très fort';
// A whole word and a longer word on the same stem, for the prefix-mark test.
const prefixBody = 'the grocer and the grocery';

const search = (token: string, query: string) =>
  request(app).get(`/v1/messages/search?${query}`).set(auth(token));

describe('message search', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({
      where: { username: { in: [userA.username, userB.username, userC.username] } },
    });

    const a = await request(app).post('/v1/auth/register').send(userA).expect(201);
    const b = await request(app).post('/v1/auth/register').send(userB).expect(201);
    const c = await request(app).post('/v1/auth/register').send(userC).expect(201);
    tokenA = a.body.data.accessToken;
    tokenB = b.body.data.accessToken;
    tokenC = c.body.data.accessToken;
    userAId = a.body.data.user.id;
    userBId = b.body.data.user.id;
    userCId = c.body.data.user.id;

    const direct = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenA))
      .send({ type: 'DIRECT', participantId: userBId })
      .expect(201);
    convAB = direct.body.data.conversation.id;

    const other = await request(app)
      .post('/v1/conversations')
      .set(auth(tokenA))
      .send({ type: 'DIRECT', participantId: userCId })
      .expect(201);
    convAC = other.body.data.conversation.id;

    // Three visible hits; the repeated term must rank above the single one.
    for (const body of [
      'the monolith answers at dawn',
      'monolith monolith monolith',
      'a monolith beyond the gate',
    ]) {
      await request(app)
        .post(`/v1/conversations/${convAB}/messages`)
        .set(auth(tokenA))
        .send({ clientId: crypto.randomUUID(), type: 'TEXT', body })
        .expect(201);
    }

    // A hit in another conversation of the same account, for the filter test.
    await request(app)
      .post(`/v1/conversations/${convAC}/messages`)
      .set(auth(tokenA))
      .send({ clientId: crypto.randomUUID(), type: 'TEXT', body: 'monolith sideways' })
      .expect(201);

    const base = {
      conversationId: convAB,
      senderId: userAId,
      clientId: crypto.randomUUID(),
      type: 'TEXT' as const,
      body: hiddenBody,
    };

    const hidden = await prisma.message.create({ data: base });
    await prisma.messageHide.create({ data: { messageId: hidden.id, userId: userAId } });

    await prisma.message.create({
      data: { ...base, clientId: crypto.randomUUID(), body: deletedBody, deletedForEveryone: true, deletedAt: new Date() },
    });
    await prisma.message.create({
      data: { ...base, clientId: crypto.randomUUID(), body: viewOnceBody, viewOnce: true },
    });
    await prisma.message.create({
      data: {
        ...base,
        clientId: crypto.randomUUID(),
        body: expiredBody,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    await prisma.message.create({
      data: { ...base, clientId: crypto.randomUUID(), body: encryptedBody, encrypted: true },
    });

    // Non-Latin and accented words must be searchable, so a term extractor that
    // only knows [a-z] shows up here as an empty page.
    for (const body of [arabicBody, cyrillicBody, accentedBody, prefixBody]) {
      await request(app)
        .post(`/v1/conversations/${convAB}/messages`)
        .set(auth(tokenA))
        .send({ clientId: crypto.randomUUID(), type: 'TEXT', body })
        .expect(201);
    }

    // Equal-rank rows for the keyset cursor: ties are broken by seq.
    for (let index = 1; index <= 7; index += 1) {
      await prisma.message.create({
        data: {
          ...base,
          clientId: crypto.randomUUID(),
          body: `lighthouse ${index}`,
        },
      });
    }
  }, 60_000);

  afterAll(async () => {
    await prisma.conversation.deleteMany({ where: { id: { in: [convAB, convAC] } } });
    await prisma.user.deleteMany({
      where: { username: { in: [userA.username, userB.username, userC.username] } },
    });
    await prisma.$disconnect();
  });

  it('ranks the best match first and marks the match without HTML', async () => {
    const response = await search(tokenA, 'q=monolith').expect(200);
    const { hits, hasMore, nextCursor } = response.body.data;

    expect(hasMore).toBe(false);
    expect(nextCursor).toBeNull();
    expect(hits).toHaveLength(4);
    expect(hits[0].message.body).toBe('monolith monolith monolith');
    expect(hits[0].message.sender.id).toBe(userAId);

    for (const hit of hits) {
      expect(hit.snippet).toContain(`${SEARCH_HIGHLIGHT.open}monolith${SEARCH_HIGHLIGHT.close}`);
      expect(hit.snippet).not.toContain('<');
      expect(hit.snippet).not.toContain('>');
    }
  });

  it('excludes hidden, deleted, view-once, expired and encrypted messages', async () => {
    const visible = await search(tokenA, 'q=monolith').expect(200);
    const bodies = visible.body.data.hits.map((hit: { message: { body: string } }) => hit.message.body);
    for (const body of [deletedBody, viewOnceBody, expiredBody, encryptedBody]) {
      expect(bodies).not.toContain(body);
    }

    // A hide is per-user: the sender's own copy disappears, the peer's does not.
    expect(bodies).not.toContain(hiddenBody);
    const peer = await search(tokenB, 'q=monolith').expect(200);
    expect(peer.body.data.hits.map((hit: { message: { body: string } }) => hit.message.body)).toContain(
      hiddenBody,
    );
  });

  it('never searches another account’s conversations', async () => {
    const response = await search(tokenC, 'q=monolith').expect(200);
    const hits = response.body.data.hits as Array<{ message: { conversationId: string; body: string } }>;

    expect(hits).toHaveLength(1);
    expect(hits[0]?.message.conversationId).toBe(convAC);
    expect(hits[0]?.message.body).toBe('monolith sideways');
  });

  it('narrows to one conversation and rejects an unrelated one', async () => {
    const narrowed = await search(tokenA, `q=monolith&conversationId=${convAC}`).expect(200);
    const hits = narrowed.body.data.hits as Array<{ message: { conversationId: string } }>;
    expect(hits).toHaveLength(1);
    expect(hits.every((hit) => hit.message.conversationId === convAC)).toBe(true);

    const stranger = await search(tokenC, `q=monolith&conversationId=${convAB}`).expect(200);
    expect(stranger.body.data.hits).toEqual([]);
  });

  it('paginates by rank then seq without skipping or repeating', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;

    do {
      const query = cursor
        ? `q=lighthouse&limit=3&cursor=${encodeURIComponent(cursor)}`
        : 'q=lighthouse&limit=3';
      const response = await search(tokenA, query).expect(200);
      const page = response.body.data as {
        hits: Array<{ message: { id: string } }>;
        hasMore: boolean;
        nextCursor: string | null;
      };
      seen.push(...page.hits.map((hit) => hit.message.id));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);

    expect(pages).toBe(3);
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
  });

  it('matches words in Arabic, Cyrillic and accented scripts', async () => {
    // Prefix search starts at the beginning of a lexeme, and Arabic joins its
    // article to the noun, so the query carries the article too.
    const arabic = await search(tokenA, `q=${encodeURIComponent('المونوليث')}`).expect(200);
    expect(arabic.body.data.hits).toHaveLength(1);
    expect(arabic.body.data.hits[0].message.body).toBe(arabicBody);
    expect(arabic.body.data.hits[0].snippet).toContain(
      `${SEARCH_HIGHLIGHT.open}المونوليث${SEARCH_HIGHLIGHT.close}`,
    );

    const cyrillic = await search(tokenA, `q=${encodeURIComponent('Москвы')}`).expect(200);
    expect(cyrillic.body.data.hits.map((hit: { message: { body: string } }) => hit.message.body)).toEqual([
      cyrillicBody,
    ]);

    const accented = await search(tokenA, `q=${encodeURIComponent('café')}`).expect(200);
    expect(accented.body.data.hits.map((hit: { message: { body: string } }) => hit.message.body)).toEqual([
      accentedBody,
    ]);
  });

  it('finds an accented word when the query has no accents', async () => {
    const plain = await search(tokenA, 'q=cafe').expect(200);
    const hits = plain.body.data.hits as Array<{ message: { body: string }; snippet: string }>;
    expect(hits.map((hit) => hit.message.body)).toEqual([accentedBody]);

    // The snippet keeps the accent and still marks the matched word.
    expect(hits[0]!.snippet).toContain(`${SEARCH_HIGHLIGHT.open}café${SEARCH_HIGHLIGHT.close}`);
    expect(hits[0]!.snippet).not.toContain('<');

    // The accented spelling still matches the same message.
    const accented = await search(tokenA, `q=${encodeURIComponent('très')}`).expect(200);
    expect(
      accented.body.data.hits.map((hit: { message: { body: string } }) => hit.message.body),
    ).toEqual([accentedBody]);
  });

  it('marks whole words only in a ts_headline snippet too', async () => {
    const response = await search(tokenA, 'q=grocer').expect(200);
    const hits = response.body.data.hits as Array<{ message: { body: string }; snippet: string }>;

    expect(hits.map((hit) => hit.message.body)).toEqual([prefixBody]);
    expect(hits[0]!.snippet).toContain(`${SEARCH_HIGHLIGHT.open}grocer${SEARCH_HIGHLIGHT.close}`);
    expect(hits[0]!.snippet).not.toContain(
      `${SEARCH_HIGHLIGHT.open}grocery${SEARCH_HIGHLIGHT.close}`,
    );
    expect(hits[0]!.snippet).not.toContain(`${SEARCH_HIGHLIGHT.open}grocer)`);
  });

  it('rejects a malformed cursor and a one-character query', async () => {
    await search(tokenA, 'q=lighthouse&cursor=not-a-cursor').expect(400);
    await search(tokenA, 'q=a').expect(400);
  });

  it('rate-limits searches per account', async () => {
    // Another account's traffic must neither use up nor reopen this budget, so
    // only user C is pushed to the cap and user B proves it is still open.
    const statuses: number[] = [];
    let limited: { code?: string; message?: string } | null = null;

    for (let attempt = 0; attempt < 40; attempt += 1) {
      const response = await search(tokenC, 'q=monolith');
      statuses.push(response.status);
      if (response.status === 429) {
        limited = response.body.error;
        break;
      }
    }

    expect(statuses.filter((status) => status === 200).length).toBeGreaterThan(0);
    expect(statuses[statuses.length - 1]).toBe(429);
    expect(limited?.code).toBe('RATE_LIMITED');

    await search(tokenB, 'q=monolith').expect(200);
  });

  it('treats a query with no words as an empty page', async () => {
    const response = await search(tokenA, 'q=..').expect(200);
    expect(response.body.data).toEqual({ hits: [], hasMore: false, nextCursor: null });
  });
});
