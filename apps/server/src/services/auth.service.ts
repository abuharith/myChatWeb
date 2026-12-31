import { createHash } from 'node:crypto';
import type { LoginInput, RegisterInput, ResetPasswordInput } from '@voidlink/shared';
import { normalizeRecoveryCode } from '@voidlink/shared';
import { env } from '../config/env';
import { hashPassword, verifyPassword } from '../lib/password';
import { prisma } from '../lib/prisma';
import { conflict, forbidden, unauthorized } from '../lib/errors';
import { generateRecoveryCode } from '../lib/recovery';
import {
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../lib/tokens';
import { createUser, findByIdentifier } from '../repositories/users.repo';
import type { User } from '../generated/prisma/client';
import { disconnectUserSockets } from '../lib/realtime';
import * as pushService from './push.service';

export interface SessionMeta {
  ip?: string;
  userAgent?: string;
}

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  email: string;
  avatarUrl: string | null;
  role: 'USER' | 'MODERATOR' | 'ADMIN';
}

export interface IssuedSession {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
}

/** Register and password reset also return the new recovery code, once. */
export interface IssuedRecoverySession extends IssuedSession {
  recoveryCode: string;
}

// Checked when an account has no recovery code, so a missing row and a wrong
// code take the same time and do not reveal which accounts exist.
const dummyRecoveryHash = hashPassword('voidlink-dummy-recovery-code');

// Checked when a sign-in names no account, so unknown and wrong-password
// attempts take the same time and return the same answer.
const dummyPasswordHash = hashPassword('voidlink-dummy-password');

export const toPublicUser = (user: User): PublicUser => ({
  id: user.id,
  username: user.username,
  displayName: user.displayName,
  email: user.email,
  avatarUrl: user.avatarUrl,
  role: user.role,
});

function hashIp(ip?: string): string | null {
  if (!ip) return null;
  return createHash('sha256').update(ip).digest('hex').slice(0, 32);
}

function refreshExpiry(): Date {
  return new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
}

async function issueSession(user: User, meta: SessionMeta): Promise<IssuedSession> {
  const session = await prisma.session.create({
    data: {
      userId: user.id,
      refreshTokenHash: `pending:${user.id}:${Date.now()}`,
      expiresAt: refreshExpiry(),
      ipHash: hashIp(meta.ip),
      userAgent: meta.userAgent?.slice(0, 500) ?? null,
    },
  });

  const refreshToken = signRefreshToken(user.id, session.id);
  await prisma.session.update({
    where: { id: session.id },
    data: { refreshTokenHash: hashToken(refreshToken) },
  });

  return {
    user: toPublicUser(user),
    accessToken: signAccessToken({
      id: user.id,
      role: user.role,
      tokenVersion: user.tokenVersion,
    }),
    refreshToken,
  };
}

/**
 * Invite-only sign-up (WP-F F1). A code is needed as soon as any account exists;
 * only the very first account on an empty database is exempt, so the owner can
 * register it and then promote it with `admin:first`.
 */
export function inviteRequired(inviteOnly: boolean, accountExists: boolean): boolean {
  return inviteOnly && accountExists;
}

const INVITE_REQUIRED_MESSAGE = 'Sign-up is invite-only. Ask the owner for an invite code.';

export async function register(
  input: RegisterInput,
  meta: SessionMeta,
  options: { inviteOnly?: boolean } = {},
): Promise<IssuedRecoverySession> {
  const email = input.email.toLowerCase();
  const existing = await prisma.user.findFirst({
    where: { OR: [{ email }, { username: input.username }] },
    select: { email: true, username: true },
  });
  if (existing) {
    throw conflict(
      existing.email === email ? 'That email is already registered' : 'That username is taken',
    );
  }

  const inviteCode = input.inviteCode?.trim();
  // Refuse an obvious missing code before the expensive password hashing. The
  // transaction below repeats this check under a lock.
  if (options.inviteOnly && !inviteCode) {
    // Every account row counts, deleted ones included: only an empty database
    // gets the first-account exemption.
    const accounts = await prisma.user.count();
    if (inviteRequired(true, accounts > 0)) throw forbidden(INVITE_REQUIRED_MESSAGE);
  }

  const recoveryCode = generateRecoveryCode();
  const [passwordHash, recoveryCodeHash] = await Promise.all([
    hashPassword(input.password),
    hashPassword(normalizeRecoveryCode(recoveryCode)),
  ]);
  const userData = {
    username: input.username,
    displayName: input.displayName,
    email,
    passwordHash,
    recoveryCodeHash,
  };
  let user: User;
  try {
    if (!options.inviteOnly) {
      user = await createUser(userData);
    } else {
      // One transaction per sign-up, serialized by a lock: on an empty database
      // two requests cannot both take the first-account exemption, and the code
      // is checked and spent together with the account row, so a duplicate
      // account cannot burn a code and two sign-ups cannot share the last use.
      // The code never appears in an error or a log line.
      user = await prisma.$transaction(async (tx) => {
        // Cast the void result to text so Prisma can read the row.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('voidlink_signup_bootstrap'))::text`;
        const accounts = await tx.user.count();
        if (inviteRequired(true, accounts > 0)) {
          if (!inviteCode) throw forbidden(INVITE_REQUIRED_MESSAGE);
          const now = new Date();
          const consumed = await tx.$queryRaw<Array<{ id: string }>>`
            UPDATE "signup_invites"
            SET "uses" = "uses" + 1
            WHERE "code" = ${inviteCode}
              AND "revokedAt" IS NULL
              AND ("expiresAt" IS NULL OR "expiresAt" > ${now})
              AND "uses" < "maxUses"
            RETURNING "id"
          `;
          if (consumed.length === 0) {
            const invite = await tx.signupInvite.findUnique({ where: { code: inviteCode } });
            if (!invite) throw forbidden('That invite code is not valid');
            if (invite.revokedAt) throw forbidden('That invite code was revoked');
            if (invite.expiresAt && invite.expiresAt <= now) {
              throw forbidden('That invite code has expired');
            }
            throw forbidden('That invite code has reached its use limit');
          }
        }
        return createUser(userData, tx);
      });
    }
  } catch (error) {
    if (
      error instanceof Error &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    ) {
      throw conflict('That email or username is already registered');
    }
    throw error;
  }

  // A new account on a browser that held another account's push device starts
  // with no push row; the old account stops getting notifications on it.
  await pushService.releaseOtherAccounts(input.pushEndpoint, user.id);

  return { ...(await issueSession(user, meta)), recoveryCode };
}

/**
 * A forgotten password bought with the recovery code from sign-up. The old
 * code is spent, every session ends, and a fresh code is returned once.
 */
export async function resetPassword(
  input: ResetPasswordInput,
  meta: SessionMeta,
): Promise<IssuedRecoverySession> {
  const user = await findByIdentifier(input.identifier);
  const invalid = () => unauthorized('That username or recovery code is not correct');

  // Verify the code before checking the ban, so a wrong code for a banned
  // account looks the same as a wrong code for any account. A banned account
  // with the right code still gets 403 below.
  const code = normalizeRecoveryCode(input.recoveryCode);
  const storedHash = user?.recoveryCodeHash ?? (await dummyRecoveryHash);
  const valid = await verifyPassword(storedHash, code);
  if (!user || !user.recoveryCodeHash || !user.passwordHash || !valid) throw invalid();
  if (user.bannedAt) throw forbidden('This account is suspended');

  const recoveryCode = generateRecoveryCode();
  const [passwordHash, recoveryCodeHash] = await Promise.all([
    hashPassword(input.newPassword),
    hashPassword(normalizeRecoveryCode(recoveryCode)),
  ]);

  const [, updatedUser] = await prisma.$transaction([
    prisma.session.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
    prisma.user.update({
      where: { id: user.id },
      data: { passwordHash, recoveryCodeHash, tokenVersion: { increment: 1 } },
    }),
  ]);
  await disconnectUserSockets(user.id, 'password_reset');

  // The new session may come from a browser that belonged to another account.
  await pushService.releaseOtherAccounts(input.pushEndpoint, user.id);

  return { ...(await issueSession(updatedUser, meta)), recoveryCode };
}

export async function login(input: LoginInput, meta: SessionMeta): Promise<IssuedSession> {
  const user = await findByIdentifier(input.identifier);
  // Always run one password check: unknown names check against a dummy hash,
  // so timing and the error message do not reveal which accounts exist. The
  // ban check runs only after a correct password for the same reason.
  const storedHash = user?.passwordHash ?? (await dummyPasswordHash);
  const valid = await verifyPassword(storedHash, input.password);
  if (!user || !user.passwordHash || user.deletedAt || !valid) {
    throw unauthorized('Invalid credentials');
  }
  if (user.bannedAt) throw forbidden('This account is suspended');

  // Only after the password is checked: a browser that was signed in to another
  // account leaves that account's push row behind, so it is removed here. A
  // login by the same account keeps its row.
  await pushService.releaseOtherAccounts(input.pushEndpoint, user.id);

  return issueSession(user, meta);
}

/**
 * Refresh rotation with reuse detection: the presented token must match the
 * stored digest. A valid-but-unknown token means an old token was replayed, so
 * every session for that user is revoked.
 */
export async function rotate(refreshToken: string, meta: SessionMeta): Promise<IssuedSession> {
  const claims = verifyRefreshToken(refreshToken);
  const digest = hashToken(refreshToken);

  const session = await prisma.session.findUnique({
    where: { refreshTokenHash: digest },
    include: { user: true },
  });

  if (!session || session.revokedAt || session.expiresAt < new Date()) {
    await prisma.session.updateMany({
      where: { userId: claims.sub, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    throw unauthorized('Session expired, please sign in again');
  }

  if (session.user.bannedAt) {
    throw forbidden('This account is suspended');
  }

  const nextToken = signRefreshToken(session.userId, session.id);
  await prisma.session.update({
    where: { id: session.id },
    data: {
      refreshTokenHash: hashToken(nextToken),
      lastUsedAt: new Date(),
      expiresAt: refreshExpiry(),
      ipHash: hashIp(meta.ip) ?? session.ipHash,
      userAgent: meta.userAgent?.slice(0, 500) ?? session.userAgent,
    },
  });

  return {
    user: toPublicUser(session.user),
    accessToken: signAccessToken({
      id: session.userId,
      role: session.user.role,
      tokenVersion: session.user.tokenVersion,
    }),
    refreshToken: nextToken,
  };
}

export async function logout(refreshToken: string | undefined): Promise<void> {
  if (!refreshToken) return;
  await prisma.session
    .updateMany({
      where: { refreshTokenHash: hashToken(refreshToken) },
      data: { revokedAt: new Date() },
    })
    .catch(() => {});
}

export async function currentUser(userId: string): Promise<PublicUser> {
  const user = await prisma.user.findFirst({ where: { id: userId, deletedAt: null } });
  if (!user) throw unauthorized();
  return toPublicUser(user);
}
