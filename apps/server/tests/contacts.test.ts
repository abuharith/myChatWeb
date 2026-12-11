import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

// Contacts, blocks and reports over the real app and database. These are the
// lists that decide who sees a story and who may open a direct message, so the
// test checks the rules at the API edge, not only the stored rows.
const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const accounts = {
  owner: {
    username: `con_a_${suffix}`,
    displayName: 'Contact Ashka',
    email: `con_a_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
  friend: {
    username: `con_b_${suffix}`,
    displayName: 'Contact Rune',
    email: `con_b_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
  stranger: {
    username: `con_c_${suffix}`,
    displayName: 'Contact Vane',
    email: `con_c_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
};

const tokens: Record<keyof typeof accounts, string> = {
  owner: '',
  friend: '',
  stranger: '',
};
const ids: Record<keyof typeof accounts, string> = { owner: '', friend: '', stranger: '' };

async function sendMessage(token: string, conversationId: string, status = 201) {
  return request(app)
    .post(`/v1/conversations/${conversationId}/messages`)
    .set(auth(token))
    .send({
      conversationId,
      clientId: crypto.randomUUID(),
      type: 'TEXT',
      body: 'A word',
    })
    .expect(status);
}

describe('contacts, blocks and reports', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({
      where: {
        username: { in: Object.values(accounts).map((account) => account.username) },
      },
    });

    for (const key of Object.keys(accounts) as Array<keyof typeof accounts>) {
      const response = await request(app)
        .post('/v1/auth/register')
        .send(accounts[key])
        .expect(201);
      tokens[key] = response.body.data.accessToken;
      ids[key] = response.body.data.user.id;
    }
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: {
        username: { in: Object.values(accounts).map((account) => account.username) },
      },
    });
    await prisma.$disconnect();
  });

  it('adds a contact, marks it as close circle and removes it', async () => {
    const added = await request(app)
      .post('/v1/contacts')
      .set(auth(tokens.owner))
      .send({ userId: ids.friend })
      .expect(201);
    expect(added.body.data.contact.user.id).toBe(ids.friend);
    expect(added.body.data.contact.favorite).toBe(false);

    // Adding twice is safe and keeps one row.
    await request(app)
      .post('/v1/contacts')
      .set(auth(tokens.owner))
      .send({ userId: ids.friend })
      .expect(201);

    const list = await request(app).get('/v1/contacts').set(auth(tokens.owner)).expect(200);
    expect(list.body.data.contacts).toHaveLength(1);

    const favourite = await request(app)
      .patch(`/v1/contacts/${ids.friend}`)
      .set(auth(tokens.owner))
      .send({ favorite: true })
      .expect(200);
    expect(favourite.body.data.contact.favorite).toBe(true);

    // The friend does not list the owner, so their own list stays empty.
    const otherSide = await request(app)
      .get('/v1/contacts')
      .set(auth(tokens.friend))
      .expect(200);
    expect(otherSide.body.data.contacts).toEqual([]);

    await request(app)
      .delete(`/v1/contacts/${ids.friend}`)
      .set(auth(tokens.owner))
      .expect(200);
    const empty = await request(app)
      .get('/v1/contacts')
      .set(auth(tokens.owner))
      .expect(200);
    expect(empty.body.data.contacts).toEqual([]);

    // Adding again revives the same row instead of failing on the unique key.
    const again = await request(app)
      .post('/v1/contacts')
      .set(auth(tokens.owner))
      .send({ userId: ids.friend })
      .expect(201);
    expect(again.body.data.contact.user.id).toBe(ids.friend);

    await request(app)
      .post('/v1/contacts')
      .set(auth(tokens.owner))
      .send({ userId: ids.owner })
      .expect(400);
  });

  it('blocks an account, hides it and stops direct messages until unblocked', async () => {
    const conversation = await request(app)
      .post('/v1/conversations')
      .set(auth(tokens.friend))
      .send({ type: 'DIRECT', participantId: ids.owner })
      .expect(201);
    const conversationId = conversation.body.data.conversation.id;
    await sendMessage(tokens.friend, conversationId);

    const blocked = await request(app)
      .post('/v1/contacts/blocks')
      .set(auth(tokens.owner))
      .send({ userId: ids.friend, reason: 'Too loud' })
      .expect(201);
    expect(blocked.body.data.blocked.user.id).toBe(ids.friend);
    expect(blocked.body.data.blocked.reason).toBe('Too loud');

    // The block hides the contact in both directions and refuses messages.
    const list = await request(app).get('/v1/contacts').set(auth(tokens.owner)).expect(200);
    expect(list.body.data.contacts).toEqual([]);

    const blockList = await request(app)
      .get('/v1/contacts/blocked')
      .set(auth(tokens.owner))
      .expect(200);
    expect(blockList.body.data.blocked).toHaveLength(1);

    const refused = await sendMessage(tokens.friend, conversationId, 403);
    expect(refused.body.error.message).toBe('You cannot message this account');

    // Adding a blocked account is refused; unblocking brings the contact back.
    await request(app)
      .post('/v1/contacts')
      .set(auth(tokens.owner))
      .send({ userId: ids.friend })
      .expect(409);

    await request(app)
      .delete(`/v1/contacts/blocks/${ids.friend}`)
      .set(auth(tokens.owner))
      .expect(200);

    const restored = await request(app)
      .get('/v1/contacts')
      .set(auth(tokens.owner))
      .expect(200);
    expect(
      restored.body.data.contacts.map((c: { user: { id: string } }) => c.user.id),
    ).toContain(ids.friend);
    await sendMessage(tokens.friend, conversationId);
  });

  it('files a report and lists it for the reporter only', async () => {
    const report = await request(app)
      .post('/v1/contacts/reports')
      .set(auth(tokens.owner))
      .send({ userId: ids.friend, category: 'SPAM', details: 'Sent repeated ads' })
      .expect(201);
    expect(report.body.data.report.category).toBe('SPAM');
    expect(report.body.data.report.status).toBe('OPEN');
    expect(report.body.data.report.reportedUser.id).toBe(ids.friend);

    const mine = await request(app)
      .get('/v1/contacts/reports')
      .set(auth(tokens.owner))
      .expect(200);
    expect(mine.body.data.reports).toHaveLength(1);

    const theirs = await request(app)
      .get('/v1/contacts/reports')
      .set(auth(tokens.friend))
      .expect(200);
    expect(theirs.body.data.reports).toEqual([]);

    await request(app)
      .post('/v1/contacts/reports')
      .set(auth(tokens.owner))
      .send({ userId: ids.owner, category: 'OTHER' })
      .expect(400);
  });

  it('enforces who can message a direct conversation', async () => {
    const conversation = await request(app)
      .post('/v1/conversations')
      .set(auth(tokens.stranger))
      .send({ type: 'DIRECT', participantId: ids.owner })
      .expect(201);
    const conversationId = conversation.body.data.conversation.id;

    await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(tokens.owner))
      .send({ whoCanMessage: 'CONTACTS' })
      .expect(200);
    await sendMessage(tokens.stranger, conversationId, 403);

    // The owner adds the stranger, so the same message now reaches them.
    await request(app)
      .post('/v1/contacts')
      .set(auth(tokens.owner))
      .send({ userId: ids.stranger })
      .expect(201);
    await sendMessage(tokens.stranger, conversationId);

    await request(app)
      .patch('/v1/users/me/settings')
      .set(auth(tokens.owner))
      .send({ whoCanMessage: 'NOBODY' })
      .expect(200);
    await sendMessage(tokens.stranger, conversationId, 403);
  });
});
