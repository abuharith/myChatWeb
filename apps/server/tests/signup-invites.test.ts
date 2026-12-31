import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { inviteRequired } from '../src/services/auth.service';

// Invite-only sign-up (WP-F F1) over the real app and database: the gate, the
// admin list/create/revoke routes, one-time and limited-use codes, expiry,
// revoked codes, brute-force rate limiting and the bootstrap exemption.
const openApp = createApp();
const inviteApp = createApp({ inviteOnly: true });
const suffix = Math.random().toString(36).slice(2, 8);
const prefix = `inv_${suffix}_`;
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const adminAccount = {
  username: `${prefix}admin`,
  displayName: 'Invite Admin',
  email: `${prefix}admin@voidlink.test`,
  password: 'voidlink-test-pass',
};
const memberAccount = {
  username: `${prefix}member`,
  displayName: 'Invite Member',
  email: `${prefix}member@voidlink.test`,
  password: 'voidlink-test-pass',
};

let adminToken = '';
let memberToken = '';

function signup(label: string) {
  return {
    username: `${prefix}${label}`,
    displayName: `Invite ${label}`,
    email: `${prefix}${label}@voidlink.test`,
    password: 'voidlink-test-pass',
  };
}

async function createInvite(
  body: Record<string, unknown>,
): Promise<{ id: string; code: string; maxUses: number; state: string }> {
  const response = await request(inviteApp)
    .post('/v1/admin/signup-invites')
    .set(auth(adminToken))
    .send(body)
    .expect(201);
  return response.body.data.invite;
}

describe('invite-only sign-up', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { username: { startsWith: prefix } } });

    // The open (test) app creates the first admin and a plain member account.
    for (const account of [adminAccount, memberAccount]) {
      await request(openApp).post('/v1/auth/register').send(account).expect(201);
    }
    await prisma.user.update({
      where: { username: adminAccount.username },
      data: { role: 'ADMIN' },
    });
    const adminLogin = await request(openApp)
      .post('/v1/auth/login')
      .send({ identifier: adminAccount.username, password: adminAccount.password })
      .expect(200);
    adminToken = adminLogin.body.data.accessToken;
    const memberLogin = await request(openApp)
      .post('/v1/auth/login')
      .send({ identifier: memberAccount.username, password: memberAccount.password })
      .expect(200);
    memberToken = memberLogin.body.data.accessToken;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { username: { startsWith: prefix } } });
    await prisma.$disconnect();
  });

  it('requires an invite code once any account exists; only the first account is exempt', async () => {
    // Pure rule: an empty database may make its very first account; from the
    // second account on, every sign-up needs a code (even before an admin is
    // promoted).
    expect(inviteRequired(true, false)).toBe(false);
    expect(inviteRequired(true, true)).toBe(true);
    expect(inviteRequired(false, true)).toBe(false);

    const missing = await request(inviteApp)
      .post('/v1/auth/register')
      .set('X-Forwarded-For', '198.51.100.11')
      .send(signup('nocode'))
      .expect(403);
    expect(missing.body.error.message).toMatch(/invite-only/i);

    const wrong = await request(inviteApp)
      .post('/v1/auth/register')
      .set('X-Forwarded-For', '198.51.100.12')
      .send({ ...signup('wrong'), inviteCode: 'not-a-real-code' })
      .expect(403);
    expect(wrong.body.error.message).toBe('That invite code is not valid');
    expect(await prisma.user.findUnique({ where: { username: `${prefix}wrong` } })).toBeNull();
  });

  it('keeps invite routes admin-only', async () => {
    await request(inviteApp).get('/v1/admin/signup-invites').expect(401);
    await request(inviteApp)
      .post('/v1/admin/signup-invites')
      .send({})
      .expect(401);
    await request(inviteApp)
      .get('/v1/admin/signup-invites')
      .set(auth(memberToken))
      .expect(403);
    await request(inviteApp)
      .post('/v1/admin/signup-invites')
      .set(auth(memberToken))
      .send({})
      .expect(403);
    await request(inviteApp)
      .post('/v1/admin/signup-invites/anything/revoke')
      .set(auth(memberToken))
      .send({})
      .expect(403);
  });

  it('creates a one-time code that works once, then lists it as used', async () => {
    const invite = await createInvite({ maxUses: 1, expiresInHours: 24 });
    expect(invite.code).toHaveLength(16);
    expect(invite.maxUses).toBe(1);
    expect(invite.state).toBe('VALID');

    const used = await request(inviteApp)
      .post('/v1/auth/register')
      .set('X-Forwarded-For', '198.51.100.21')
      .send({ ...signup('one'), inviteCode: invite.code })
      .expect(201);
    expect(used.body.data.recoveryCode).toBeTruthy();
    expect(JSON.stringify(used.body)).not.toContain(invite.code);

    const again = await request(inviteApp)
      .post('/v1/auth/register')
      .set('X-Forwarded-For', '198.51.100.22')
      .send({ ...signup('two'), inviteCode: invite.code })
      .expect(403);
    expect(again.body.error.message).toBe('That invite code has reached its use limit');

    const list = await request(inviteApp)
      .get('/v1/admin/signup-invites')
      .set(auth(adminToken))
      .expect(200);
    const row = list.body.data.invites.find((item: { id: string }) => item.id === invite.id);
    expect(row).toMatchObject({
      code: invite.code,
      maxUses: 1,
      uses: 1,
      state: 'USED',
      createdBy: { username: adminAccount.username },
    });
  });

  it('does not spend a code when the account already exists', async () => {
    const invite = await createInvite({ maxUses: 1, expiresInHours: 24 });

    // The same username as the admin: refused, and the one-use code is intact.
    await request(inviteApp)
      .post('/v1/auth/register')
      .set('X-Forwarded-For', '198.51.100.23')
      .send({ ...signup('dup'), username: adminAccount.username, inviteCode: invite.code })
      .expect(409);

    const list = await request(inviteApp)
      .get('/v1/admin/signup-invites')
      .set(auth(adminToken))
      .expect(200);
    const row = list.body.data.invites.find((item: { id: string }) => item.id === invite.id);
    expect(row).toMatchObject({ uses: 0, state: 'VALID' });

    await request(inviteApp)
      .post('/v1/auth/register')
      .set('X-Forwarded-For', '198.51.100.24')
      .send({ ...signup('dup'), inviteCode: invite.code })
      .expect(201);
  });

  it('allows a limited-use code to be used up to its limit', async () => {
    const invite = await createInvite({ maxUses: 2, expiresInHours: 24 });

    for (const [index, label] of ['lim1', 'lim2'].entries()) {
      await request(inviteApp)
        .post('/v1/auth/register')
        .set('X-Forwarded-For', `198.51.100.3${index}`)
        .send({ ...signup(label), inviteCode: invite.code })
        .expect(201);
    }
    await request(inviteApp)
      .post('/v1/auth/register')
      .set('X-Forwarded-For', '198.51.100.32')
      .send({ ...signup('lim3'), inviteCode: invite.code })
      .expect(403);
  });

  it('refuses an expired code', async () => {
    const invite = await createInvite({ maxUses: 5, expiresInHours: 1 });
    await prisma.signupInvite.update({
      where: { id: invite.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const refused = await request(inviteApp)
      .post('/v1/auth/register')
      .set('X-Forwarded-For', '198.51.100.41')
      .send({ ...signup('expired'), inviteCode: invite.code })
      .expect(403);
    expect(refused.body.error.message).toBe('That invite code has expired');

    const list = await request(inviteApp)
      .get('/v1/admin/signup-invites')
      .set(auth(adminToken))
      .expect(200);
    const row = list.body.data.invites.find((item: { id: string }) => item.id === invite.id);
    expect(row).toMatchObject({ state: 'EXPIRED' });
  });

  it('revokes a code and refuses it at once', async () => {
    const invite = await createInvite({ maxUses: 5, expiresInHours: 24 });

    const revoked = await request(inviteApp)
      .post(`/v1/admin/signup-invites/${invite.id}/revoke`)
      .set(auth(adminToken))
      .send({})
      .expect(200);
    expect(revoked.body.data.invite).toMatchObject({ state: 'REVOKED' });

    // Revoking twice is safe and gives the same answer.
    await request(inviteApp)
      .post(`/v1/admin/signup-invites/${invite.id}/revoke`)
      .set(auth(adminToken))
      .send({})
      .expect(200);
    await request(inviteApp)
      .post('/v1/admin/signup-invites/does-not-exist/revoke')
      .set(auth(adminToken))
      .send({})
      .expect(404);

    const refused = await request(inviteApp)
      .post('/v1/auth/register')
      .set('X-Forwarded-For', '198.51.100.51')
      .send({ ...signup('revoked'), inviteCode: invite.code })
      .expect(403);
    expect(refused.body.error.message).toBe('That invite code was revoked');
  });

  it('rate-limits invite code guesses per IP', async () => {
    const ip = '203.0.113.9';
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await request(inviteApp)
        .post('/v1/auth/register')
        .set('X-Forwarded-For', ip)
        .send({ ...signup(`guess${attempt}`), inviteCode: `wrong-guess-${attempt}` })
        .expect(403);
    }

    // Even a real code is refused once the bucket is spent; a different IP
    // still has its own budget.
    const invite = await createInvite({ maxUses: 2, expiresInHours: 24 });
    await request(inviteApp)
      .post('/v1/auth/register')
      .set('X-Forwarded-For', ip)
      .send({ ...signup('brute'), inviteCode: invite.code })
      .expect(429);

    await request(inviteApp)
      .post('/v1/auth/register')
      .set('X-Forwarded-For', '203.0.113.10')
      .send({ ...signup('brute'), inviteCode: invite.code })
      .expect(201);
  });

  it('never echoes a submitted code in an error', async () => {
    const guessed = 'S3NS1T1VE-INVITE-GUESS';
    const response = await request(inviteApp)
      .post('/v1/auth/register')
      .set('X-Forwarded-For', '198.51.100.61')
      .send({ ...signup('echo'), inviteCode: guessed })
      .expect(403);
    expect(JSON.stringify(response.body)).not.toContain(guessed);
  });
});
