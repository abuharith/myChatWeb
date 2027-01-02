import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// "Mark as unread" (WP-F F7) over the real app and database: per-account flag,
// badge of at least one, clearing on read, and input/permission guards.
const { default: request } = await import('supertest');
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const accounts = {
  dana: {
    username: `unr_a_${suffix}`,
    displayName: 'Unread Dana',
    email: `unr_a_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
  evan: {
    username: `unr_b_${suffix}`,
    displayName: 'Unread Evan',
    email: `unr_b_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
  outsider: {
    username: `unr_c_${suffix}`,
    displayName: 'Unread Outsider',
    email: `unr_c_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
};

type Key = keyof typeof accounts;
const tokens: Record<Key, string> = { dana: '', evan: '', outsider: '' };
const ids: Record<Key, string> = { dana: '', evan: '', outsider: '' };
let conversationId = '';

async function unreadCountOf(token: string): Promise<number> {
  const list = await request(app).get('/v1/conversations').set(auth(token)).expect(200);
  const row = list.body.data.conversations.find(
    (conversation: { id: string }) => conversation.id === conversationId,
  );
  return row?.unreadCount ?? -1;
}

describe('mark a chat as unread (WP-F F7)', () => {
  beforeAll(async () => {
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
    conversationId = direct.body.data.conversation.id;

    await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(tokens.evan))
      .send({ clientId: crypto.randomUUID(), type: 'TEXT', body: 'hello dana' })
      .expect(201);
  });

  afterAll(async () => {
    await prisma.conversation.deleteMany({
      where: { participants: { some: { userId: { in: Object.values(ids) } } } },
    });
    await prisma.user.deleteMany({
      where: { username: { in: Object.values(accounts).map((account) => account.username) } },
    });
    await prisma.$disconnect();
  });

  it('needs a signed-in participant and a boolean body', async () => {
    await request(app)
      .post(`/v1/conversations/${conversationId}/unread`)
      .send({ unread: true })
      .expect(401);
    await request(app)
      .post(`/v1/conversations/${conversationId}/unread`)
      .set(auth(tokens.outsider))
      .send({ unread: true })
      .expect(403);
    await request(app)
      .post(`/v1/conversations/${conversationId}/unread`)
      .set(auth(tokens.dana))
      .send({})
      .expect(400);
    await request(app)
      .post(`/v1/conversations/${conversationId}/unread`)
      .set(auth(tokens.dana))
      .send({ unread: 'yes' })
      .expect(400);
  });

  it('brings a read chat back to one unread badge for the caller only', async () => {
    // Dana reads the chat: no unread left.
    await request(app)
      .post(`/v1/conversations/${conversationId}/read`)
      .set(auth(tokens.dana))
      .send({})
      .expect(200);
    expect(await unreadCountOf(tokens.dana)).toBe(0);

    const marked = await request(app)
      .post(`/v1/conversations/${conversationId}/unread`)
      .set(auth(tokens.dana))
      .send({ unread: true })
      .expect(200);
    expect(marked.body.data.conversation.unreadCount).toBe(1);
    expect(await unreadCountOf(tokens.dana)).toBe(1);

    // The flag belongs to Dana; Evan still has nothing unread.
    expect(await unreadCountOf(tokens.evan)).toBe(0);

    // Opening (reading) the chat clears the mark again.
    await request(app)
      .post(`/v1/conversations/${conversationId}/read`)
      .set(auth(tokens.dana))
      .send({})
      .expect(200);
    expect(await unreadCountOf(tokens.dana)).toBe(0);

    // A chat that already has unread messages keeps its real count.
    await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(tokens.evan))
      .send({ clientId: crypto.randomUUID(), type: 'TEXT', body: 'one more' })
      .expect(201);
    const prior = await unreadCountOf(tokens.dana);
    expect(prior).toBeGreaterThanOrEqual(1);
    const again = await request(app)
      .post(`/v1/conversations/${conversationId}/unread`)
      .set(auth(tokens.dana))
      .send({ unread: true })
      .expect(200);
    expect(again.body.data.conversation.unreadCount).toBe(prior);
  });
});
