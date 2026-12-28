import type { Prisma } from '../generated/prisma/client';
import { prisma } from '../lib/prisma';

/** Every account gets a settings row at registration; older rows are created on read. */
export async function ensure(userId: string) {
  return prisma.userSettings.upsert({
    where: { userId },
    update: {},
    create: { userId },
  });
}

export async function update(userId: string, data: Prisma.UserSettingsUpdateInput) {
  await ensure(userId);
  return prisma.userSettings.update({ where: { userId }, data });
}

/** The quiet-hours window and its zone, for a delivery check or a zone report. */
export async function quietWindow(userId: string) {
  return prisma.userSettings.findUnique({
    where: { userId },
    select: { dndStartsAt: true, dndEndsAt: true, timeZone: true },
  });
}

/** The preference alone, for hot paths that must not build a whole DTO. */
export async function readReceiptsEnabled(userId: string): Promise<boolean> {
  const row = await prisma.userSettings.findUnique({
    where: { userId },
    select: { readReceipts: true },
  });
  return row?.readReceipts ?? true;
}

/** Who a new direct message is allowed to come from, resolved at send time. */
export async function messagePolicy(userId: string): Promise<'EVERYONE' | 'CONTACTS' | 'NOBODY'> {
  const row = await prisma.userSettings.findUnique({
    where: { userId },
    select: { whoCanMessage: true },
  });
  return row?.whoCanMessage ?? 'EVERYONE';
}

/** Ids among `ids` who keep their last-seen time to themselves. */
export async function hiddenLastSeen(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await prisma.userSettings.findMany({
    where: { userId: { in: ids }, lastSeenVisible: false },
    select: { userId: true },
  });
  return new Set(rows.map((row) => row.userId));
}

export async function updateProfile(
  userId: string,
  data: { displayName?: string; avatarUrl?: string | null },
) {
  return prisma.user.update({ where: { id: userId }, data });
}

export async function listSessions(userId: string) {
  return prisma.session.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { lastUsedAt: 'desc' },
    select: {
      id: true,
      userAgent: true,
      refreshTokenHash: true,
      createdAt: true,
      lastUsedAt: true,
      expiresAt: true,
    },
  });
}

/** Scoped by user, so one account cannot sign another account's devices out. */
export async function revokeSession(userId: string, sessionId: string): Promise<number> {
  const result = await prisma.session.updateMany({
    where: { id: sessionId, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return result.count;
}

/** Ends every session of the account and invalidates its existing access tokens. */
export async function revokeAllSessions(userId: string): Promise<number> {
  const [revoked] = await prisma.$transaction([
    prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
    prisma.user.update({
      where: { id: userId },
      data: { tokenVersion: { increment: 1 } },
    }),
  ]);
  return revoked.count;
}
