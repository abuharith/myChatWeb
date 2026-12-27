import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

// Moderation over the real app and database: the guard, the queue, the three
// actions, the ban side effects, the account lookup and the stats cards.
const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const accounts = {
  admin: {
    username: `adm_a_${suffix}`,
    displayName: 'Admin Ashka',
    email: `adm_a_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
  reporter: {
    username: `adm_b_${suffix}`,
    displayName: 'Reporter Rune',
    email: `adm_b_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
  target: {
    username: `adm_c_${suffix}`,
    displayName: 'Target Sable',
    email: `adm_c_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
  peerAdmin: {
    username: `adm_d_${suffix}`,
    displayName: 'Admin Vane',
    email: `adm_d_${suffix}@voidlink.test`,
    password: 'voidlink-test-pass',
  },
};

type Key = keyof typeof accounts;
const tokens: Record<Key, string> = { admin: '', reporter: '', target: '', peerAdmin: '' };
const ids: Record<Key, string> = { admin: '', reporter: '', target: '', peerAdmin: '' };
const endpoint = `https://push.example.test/${suffix}/admin-device`;
const keys = { p256dh: 'BOr8n2p0Xz1k-example-key', auth: 'k3y-example-auth' };

async function fileReport(reporterToken: string, userId: string, category = 'SPAM') {
  const response = await request(app)
    .post('/v1/contacts/reports')
    .set(auth(reporterToken))
    .send({ userId, category, details: `Report ${category}` })
    .expect(201);
  return response.body.data.report.id as string;
}

describe('admin moderation', () => {
  beforeAll(async () => {
    const usernames = Object.values(accounts).map((account) => account.username);
    await prisma.user.deleteMany({ where: { username: { in: usernames } } });

    for (const key of Object.keys(accounts) as Key[]) {
      const response = await request(app)
        .post('/v1/auth/register')
        .send(accounts[key])
        .expect(201);
      tokens[key] = response.body.data.accessToken;
      ids[key] = response.body.data.user.id;
    }
    // The first token carries the USER role; promote, then sign in again so the
    // token is issued with ADMIN.
    await prisma.user.updateMany({
      where: { id: { in: [ids.admin, ids.peerAdmin] } },
      data: { role: 'ADMIN' },
    });
    const login = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: accounts.admin.username, password: accounts.admin.password })
      .expect(200);
    tokens.admin = login.body.data.accessToken;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { username: { in: Object.values(accounts).map((account) => account.username) } },
    });
    await prisma.$disconnect();
  });

  it('refuses non-admins with 403 and guests with 401', async () => {
    await request(app).get('/v1/admin/reports').set(auth(tokens.target)).expect(403);
    await request(app).get('/v1/admin/stats').set(auth(tokens.reporter)).expect(403);
    await request(app).get(`/v1/admin/users/${accounts.target.username}`).set(auth(tokens.target)).expect(403);
    await request(app)
      .post('/v1/admin/reports/any/dismiss')
      .set(auth(tokens.target))
      .send({})
      .expect(403);
    await request(app).get('/v1/admin/reports').expect(401);
  });

  it('lists open reports with reporter, target and message preview', async () => {
    await fileReport(tokens.reporter, ids.target, 'HARASSMENT');

    const conversation = await request(app)
      .post('/v1/conversations')
      .set(auth(tokens.reporter))
      .send({ type: 'DIRECT', participantId: ids.target })
      .expect(201);
    const conversationId = conversation.body.data.conversation.id as string;
    const sent = await request(app)
      .post(`/v1/conversations/${conversationId}/messages`)
      .set(auth(tokens.target))
      .send({ conversationId, clientId: crypto.randomUUID(), type: 'TEXT', body: 'Buy my token' })
      .expect(201);
    await prisma.report.create({
      data: {
        reporterId: ids.reporter,
        reportedUserId: ids.target,
        reportedMessageId: sent.body.data.message.id,
        conversationId,
        category: 'SCAM',
        details: 'Spam link',
      },
    });

    const queue = await request(app)
      .get('/v1/admin/reports?status=OPEN')
      .set(auth(tokens.admin))
      .expect(200);
    const reports = queue.body.data.reports as Array<{
      category: string;
      reporter: { username: string };
      targetUser: { username: string };
      targetMessage: { body: string } | null;
    }>;
    expect(reports.length).toBeGreaterThanOrEqual(2);
    expect(reports.some((report) => report.reporter.username === accounts.reporter.username)).toBe(
      true,
    );
    const withMessage = reports.find((report) => report.category === 'SCAM');
    expect(withMessage?.targetUser.username).toBe(accounts.target.username);
    expect(withMessage?.targetMessage?.body).toBe('Buy my token');
  });

  it('warns an account, records the action and notifies it', async () => {
    const reportId = await fileReport(tokens.reporter, ids.target, 'SPAM');
    const result = await request(app)
      .post(`/v1/admin/reports/${reportId}/warn`)
      .set(auth(tokens.admin))
      .send({ note: 'First warning' })
      .expect(200);
    expect(result.body.data.report.status).toBe('RESOLVED');
    expect(result.body.data.report.handledBy.username).toBe(accounts.admin.username);

    const actions = await prisma.moderationAction.findMany({
      where: { targetUserId: ids.target, action: 'WARN' },
    });
    expect(actions).toHaveLength(1);
    expect(actions[0]?.actorId).toBe(ids.admin);
    expect(actions[0]?.reason).toBe('First warning');

    const note = await prisma.notification.findFirst({
      where: { userId: ids.target, type: 'SYSTEM' },
      orderBy: { createdAt: 'desc' },
    });
    expect(note).not.toBeNull();
    expect((note?.payload as { body?: string }).body).toBe('First warning');

    // A closed report cannot be handled twice.
    await request(app)
      .post(`/v1/admin/reports/${reportId}/warn`)
      .set(auth(tokens.admin))
      .send({})
      .expect(409);
  });

  it('dismisses a report and records the action', async () => {
    const reportId = await fileReport(tokens.reporter, ids.target, 'OTHER');
    const result = await request(app)
      .post(`/v1/admin/reports/${reportId}/dismiss`)
      .set(auth(tokens.admin))
      .send({ note: 'No rule broken' })
      .expect(200);
    expect(result.body.data.report.status).toBe('DISMISSED');

    const action = await prisma.moderationAction.findFirst({
      where: { targetUserId: ids.target, action: 'DISMISS_REPORT' },
      orderBy: { createdAt: 'desc' },
    });
    expect(action?.reason).toBe('No rule broken');
    expect(action?.actorId).toBe(ids.admin);
  });

  it('bans an account, ends its sessions, drops its push devices and blocks sign-in', async () => {
    await request(app)
      .post('/v1/push/subscribe')
      .set(auth(tokens.target))
      .send({ endpoint, keys })
      .expect(201);

    const reportId = await fileReport(tokens.reporter, ids.target, 'VIOLENCE');
    const result = await request(app)
      .post(`/v1/admin/reports/${reportId}/ban`)
      .set(auth(tokens.admin))
      .send({ note: 'Repeated abuse' })
      .expect(200);
    expect(result.body.data.report.status).toBe('RESOLVED');

    const banned = await prisma.user.findUniqueOrThrow({ where: { id: ids.target } });
    expect(banned.bannedAt).not.toBeNull();
    expect(banned.banReason).toBe('Repeated abuse');

    const liveSessions = await prisma.session.count({
      where: { userId: ids.target, revokedAt: null },
    });
    expect(liveSessions).toBe(0);
    const devices = await prisma.pushSubscription.count({ where: { userId: ids.target } });
    expect(devices).toBe(0);

    const action = await prisma.moderationAction.findFirst({
      where: { targetUserId: ids.target, action: 'BAN' },
    });
    expect(action?.actorId).toBe(ids.admin);
    expect(action?.reason).toBe('Repeated abuse');

    const signIn = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: accounts.target.username, password: accounts.target.password })
      .expect(403);
    expect(signIn.body.error.message).toBe('This account is suspended');
  });

  it('refuses to ban an admin', async () => {
    // The reporter is an admin too, so the target is a peer admin. The ban
    // check must name the role, not the self-ban rule.
    const reportId = await fileReport(tokens.peerAdmin, ids.admin, 'HARASSMENT');
    await request(app)
      .post(`/v1/admin/reports/${reportId}/ban`)
      .set(auth(tokens.peerAdmin))
      .send({})
      .expect(403);
    const admin = await prisma.user.findUniqueOrThrow({ where: { id: ids.admin } });
    expect(admin.bannedAt).toBeNull();
  });

  it('looks up an account with its status and history', async () => {
    const result = await request(app)
      .get(`/v1/admin/users/${accounts.target.username}`)
      .set(auth(tokens.admin))
      .expect(200);
    const lookup = result.body.data.lookup;
    expect(lookup.user.username).toBe(accounts.target.username);
    expect(lookup.user.role).toBe('USER');
    expect(lookup.user.bannedAt).not.toBeNull();
    expect(lookup.reports.length).toBeGreaterThanOrEqual(2);
    expect(lookup.actions.some((entry: { action: string }) => entry.action === 'BAN')).toBe(true);

    await request(app)
      .get('/v1/admin/users/no_such_account_here')
      .set(auth(tokens.admin))
      .expect(404);
  });

  it('returns stats with seven days of messages and calls', async () => {
    const result = await request(app).get('/v1/admin/stats').set(auth(tokens.admin)).expect(200);
    const stats = result.body.data.stats;
    expect(stats.totalUsers).toBeGreaterThanOrEqual(3);
    expect(typeof stats.openReports).toBe('number');
    expect(stats.messagesPerDay).toHaveLength(7);
    expect(stats.callsPerDay).toHaveLength(7);
    const today = stats.messagesPerDay[6];
    expect(today.count).toBeGreaterThanOrEqual(1);
    expect(today.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('serves the read-only host health card to admins only', async () => {
    await request(app).get('/v1/admin/health').expect(401);
    await request(app).get('/v1/admin/health').set(auth(tokens.target)).expect(403);

    const result = await request(app)
      .get('/v1/admin/health')
      .set(auth(tokens.admin))
      .expect(200);
    const health = result.body.data.health;
    expect(['ok', 'warn', 'down']).toContain(health.status);
    expect(health.database.ok).toBe(true);
    expect(health.api.ok).toBe(true);
    expect(health.disk.warnAtPercent).toBe(85);
    expect(typeof health.disk.usedPercent).toBe('number');
    expect(health.backup.maxAgeHours).toBe(48);
    expect(typeof health.livekit.configured).toBe('boolean');
    expect(typeof health.coturn.configured).toBe('boolean');
  });
});
