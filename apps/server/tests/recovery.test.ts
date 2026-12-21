import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  formatRecoveryCode,
  isRecoveryCode,
  normalizeRecoveryCode,
} from '@voidlink/shared';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { generateRecoveryCode } from '../src/lib/recovery';

// Account recovery over the real app and database: the code made at sign-up,
// the reset with it, the rotation and session cleanup, and the admin route
// that makes a new code for someone who lost theirs.
const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const account = (name: string) => ({
  username: `rec_${name}_${suffix}`,
  displayName: `Recovery ${name}`,
  email: `rec_${name}_${suffix}@voidlink.test`,
  password: 'voidlink-test-pass',
});

const owner = account('owner');
const banned = account('banned');
const helper = account('helper');
const admin = account('admin');

const cookieOf = (response: request.Response): string => {
  const raw = response.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const cookie = list.find((entry: string) => entry.startsWith('voidlink_rt='));
  if (!cookie) throw new Error('refresh cookie missing');
  return cookie.split(';')[0] ?? '';
};

const allUsernames = [owner.username, banned.username, helper.username, admin.username];

async function register(input: typeof owner) {
  const response = await request(app).post('/v1/auth/register').send(input).expect(201);
  return {
    recoveryCode: response.body.data.recoveryCode as string,
    accessToken: response.body.data.accessToken as string,
    userId: response.body.data.user.id as string,
    cookie: cookieOf(response),
  };
}

async function reset(identifier: string, recoveryCode: string, newPassword: string) {
  return request(app)
    .post('/v1/auth/reset-password')
    .send({ identifier, recoveryCode, newPassword });
}

describe('recovery code format', () => {
  it('makes four groups of four from the clear alphabet', () => {
    for (let round = 0; round < 25; round += 1) {
      const code = generateRecoveryCode();
      expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      expect(code).not.toMatch(/[IO01]/);
      expect(isRecoveryCode(code)).toBe(true);
    }
  });

  it('forgives case, spaces and missing dashes, and refuses bad shapes', () => {
    expect(normalizeRecoveryCode(' abcd-efgh jklm npqr ')).toBe('ABCDEFGHJKLMNPQR');
    expect(formatRecoveryCode('abcdefghjklmnpqr')).toBe('ABCD-EFGH-JKLM-NPQR');
    expect(isRecoveryCode('ABCD-EFGH-JKLM-NPQR')).toBe(true);
    expect(isRecoveryCode('ABCD-EFGH-JKLM-NPQ1')).toBe(false);
    expect(isRecoveryCode('ABCD-EFGH-JKLM-NPQ')).toBe(false);
    expect(isRecoveryCode('ABCD-EFGH-JKLM-NPQI')).toBe(false);
  });
});

describe('account recovery', () => {
  beforeAll(async () => {
    await prisma.user.deleteMany({ where: { username: { in: allUsernames } } });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { username: { in: allUsernames } } });
    await prisma.$disconnect();
  });

  let ownerCode = '';
  let ownerCookie = '';

  it('gives a new account a recovery code and stores only its hash', async () => {
    const created = await register(owner);
    ownerCode = created.recoveryCode;
    ownerCookie = created.cookie;

    expect(isRecoveryCode(ownerCode)).toBe(true);
    const row = await prisma.user.findUniqueOrThrow({ where: { username: owner.username } });
    expect(row.recoveryCodeHash).toMatch(/^\$argon2/);
    expect(row.recoveryCodeHash).not.toContain(normalizeRecoveryCode(ownerCode));
    expect(row.recoveryCodeHash).not.toBe(ownerCode);
  });

  it('refuses a wrong code and an unknown account with the same answer', async () => {
    const wrong = await reset(owner.username, 'AAAA-BBBB-CCCC-DDDD', 'a-brand-new-password');
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.message).toBe('That username or recovery code is not correct');

    const unknown = await reset(`nobody_${suffix}`, 'AAAA-BBBB-CCCC-DDDD', 'a-brand-new-password');
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.message).toBe(wrong.body.error.message);

    const badShape = await reset(owner.username, 'not-a-code', 'a-brand-new-password');
    expect(badShape.status).toBe(400);
    const shortPassword = await reset(owner.username, ownerCode, 'short');
    expect(shortPassword.status).toBe(400);

    // Neither failed try spent the code or changed the password.
    const login = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: owner.username, password: owner.password })
      .expect(200);
    expect(login.body.data.accessToken).toBeTypeOf('string');
  });

  it('resets the password with the code, rotates the code and ends old sessions', async () => {
    // A sign-in before the reset makes an older session to revoke.
    await request(app)
      .post('/v1/auth/login')
      .send({ identifier: owner.email, password: owner.password })
      .expect(200);

    const nextPassword = 'a-brand-new-password';
    // Lower case and no dashes still read as the same code.
    const resetResponse = await reset(
      owner.email.toUpperCase(),
      ownerCode.replace(/-/g, '').toLowerCase(),
      nextPassword,
    );
    expect(resetResponse.status).toBe(200);
    expect(resetResponse.body.data.user.username).toBe(owner.username);
    expect(resetResponse.body.data.accessToken).toBeTypeOf('string');

    const newCode = resetResponse.body.data.recoveryCode as string;
    expect(isRecoveryCode(newCode)).toBe(true);
    expect(newCode).not.toBe(ownerCode);
    expect(cookieOf(resetResponse)).toContain('voidlink_rt=');

    // The old refresh cookie is revoked, and the old password no longer works.
    await request(app).post('/v1/auth/refresh').set('Cookie', ownerCookie).expect(401);
    await request(app)
      .post('/v1/auth/login')
      .send({ identifier: owner.username, password: owner.password })
      .expect(401);
    await request(app)
      .post('/v1/auth/login')
      .send({ identifier: owner.username, password: nextPassword })
      .expect(200);

    // The old code is spent; the new one works.
    const oldCode = await reset(owner.username, ownerCode, 'another-password-123');
    expect(oldCode.status).toBe(401);

    const secondReset = await reset(owner.username, newCode, 'another-password-123');
    expect(secondReset.status).toBe(200);
    expect(secondReset.body.data.recoveryCode).not.toBe(newCode);
    await request(app)
      .post('/v1/auth/login')
      .send({ identifier: owner.username, password: 'another-password-123' })
      .expect(200);
  });

  it('refuses a banned account even with the right code', async () => {
    const created = await register(banned);
    await prisma.user.update({
      where: { id: created.userId },
      data: { bannedAt: new Date(), banReason: 'Test ban' },
    });
    const response = await reset(banned.username, created.recoveryCode, 'a-brand-new-password');
    expect(response.status).toBe(403);
    expect(response.body.error.message).toBe('This account is suspended');
  });

  it('lets an admin make a new code, logs it, and the old code stops working', async () => {
    const created = await register(helper);
    const adminCreated = await register(admin);
    await prisma.user.update({ where: { id: adminCreated.userId }, data: { role: 'ADMIN' } });
    const adminLogin = await request(app)
      .post('/v1/auth/login')
      .send({ identifier: admin.username, password: admin.password })
      .expect(200);
    const adminToken = adminLogin.body.data.accessToken as string;

    await request(app)
      .post(`/v1/admin/users/${helper.username}/recovery-code`)
      .set(auth(created.accessToken))
      .expect(403);
    await request(app).post(`/v1/admin/users/${helper.username}/recovery-code`).expect(401);

    const response = await request(app)
      .post(`/v1/admin/users/${helper.username}/recovery-code`)
      .set(auth(adminToken))
      .expect(200);
    const issued = response.body.data.recoveryCode as string;
    expect(isRecoveryCode(issued)).toBe(true);
    expect(issued).not.toBe(created.recoveryCode);

    const oldCode = await reset(helper.username, created.recoveryCode, 'helper-new-password');
    expect(oldCode.status).toBe(401);
    await reset(helper.username, issued, 'helper-new-password').then((res) =>
      expect(res.status).toBe(200),
    );

    const logged = await prisma.moderationAction.findMany({
      where: { targetUserId: created.userId, action: 'RESET_RECOVERY' },
    });
    expect(logged).toHaveLength(1);
    expect(logged[0]?.actorId).toBe(adminCreated.userId);

    await request(app)
      .post(`/v1/admin/users/nobody_${suffix}/recovery-code`)
      .set(auth(adminToken))
      .expect(404);

    // A banned account gets no new code.
    const bannedRow = await prisma.user.findUniqueOrThrow({ where: { username: banned.username } });
    await request(app)
      .post(`/v1/admin/users/${banned.username}/recovery-code`)
      .set(auth(adminToken))
      .expect(400);
    expect(bannedRow.bannedAt).toBeInstanceOf(Date);
  });
});
