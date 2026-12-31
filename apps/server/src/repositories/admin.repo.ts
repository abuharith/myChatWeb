import type { ModerationActionType, Prisma, ReportStatus } from '../generated/prisma/client';
import { prisma } from '../lib/prisma';
import { userSummarySelect } from '../services/dto';

const adminReportSelect = {
  id: true,
  reportedUserId: true,
  category: true,
  details: true,
  status: true,
  resolutionNote: true,
  createdAt: true,
  handledAt: true,
  reporter: { select: userSummarySelect },
  reportedUser: { select: userSummarySelect },
  handledBy: { select: userSummarySelect },
  reportedMessage: {
    select: {
      id: true,
      conversationId: true,
      body: true,
      createdAt: true,
      deletedForEveryone: true,
      sender: { select: userSummarySelect },
    },
  },
} satisfies Prisma.ReportSelect;

export type AdminReportRow = Prisma.ReportGetPayload<{ select: typeof adminReportSelect }>;

const actionSelect = {
  id: true,
  action: true,
  reason: true,
  createdAt: true,
  actor: { select: { id: true, username: true, displayName: true } },
} satisfies Prisma.ModerationActionSelect;

export type ModerationActionRow = Prisma.ModerationActionGetPayload<{
  select: typeof actionSelect;
}>;

const adminUserSelect = {
  ...userSummarySelect,
  role: true,
  bannedAt: true,
  banReason: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

export type AdminUserRow = Prisma.UserGetPayload<{ select: typeof adminUserSelect }>;

export async function listReports(status: ReportStatus, limit: number) {
  return prisma.report.findMany({
    where: { status },
    select: adminReportSelect,
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
}

export async function findReport(id: string) {
  return prisma.report.findUnique({ where: { id }, select: adminReportSelect });
}

export async function closeReport(
  id: string,
  data: { status: ReportStatus; resolutionNote: string | null; handledById: string; handledAt: Date },
) {
  await prisma.report.update({ where: { id }, data });
}

export async function createAction(data: {
  actorId: string;
  targetUserId: string | null;
  action: ModerationActionType;
  reason: string | null;
  metadata?: Prisma.InputJsonValue;
}) {
  return prisma.moderationAction.create({ data, select: actionSelect });
}

export async function findUserByUsername(username: string) {
  return prisma.user.findUnique({ where: { username }, select: adminUserSelect });
}

export async function findUserById(id: string) {
  return prisma.user.findUnique({ where: { id }, select: adminUserSelect });
}

export async function listReportsAgainstUser(userId: string, limit = 20) {
  return prisma.report.findMany({
    where: { reportedUserId: userId },
    select: adminReportSelect,
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
}

export async function listActionsAgainstUser(userId: string, limit = 20) {
  return prisma.moderationAction.findMany({
    where: { targetUserId: userId },
    select: actionSelect,
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
}

export async function banUser(userId: string, reason: string) {
  await prisma.user.update({
    where: { id: userId },
    data: { bannedAt: new Date(), banReason: reason, tokenVersion: { increment: 1 } },
  });
}

export async function setRecoveryCodeHash(userId: string, recoveryCodeHash: string) {
  await prisma.user.update({ where: { id: userId }, data: { recoveryCodeHash } });
}

/** Every live session of the account ends at once. */
export async function revokeSessions(userId: string) {
  const { count } = await prisma.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return count;
}

/** A banned account loses every device subscription. */
export async function deletePushSubscriptions(userId: string) {
  const { count } = await prisma.pushSubscription.deleteMany({ where: { userId } });
  return count;
}

const signupInviteSelect = {
  id: true,
  code: true,
  maxUses: true,
  uses: true,
  expiresAt: true,
  revokedAt: true,
  createdAt: true,
  createdBy: { select: { id: true, username: true } },
} satisfies Prisma.SignupInviteSelect;

export type SignupInviteRow = Prisma.SignupInviteGetPayload<{
  select: typeof signupInviteSelect;
}>;

export async function listSignupInvites(limit = 100) {
  return prisma.signupInvite.findMany({
    select: signupInviteSelect,
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
}

export async function findSignupInviteById(id: string) {
  return prisma.signupInvite.findUnique({ where: { id }, select: signupInviteSelect });
}

export async function createSignupInvite(data: {
  code: string;
  createdById: string;
  maxUses: number;
  expiresAt: Date;
}) {
  return prisma.signupInvite.create({ data, select: signupInviteSelect });
}

export async function revokeSignupInvite(id: string, revokedAt: Date) {
  return prisma.signupInvite.update({
    where: { id },
    data: { revokedAt },
    select: signupInviteSelect,
  });
}

export async function countUsers(): Promise<number> {
  return prisma.user.count({ where: { deletedAt: null } });
}

export async function countOpenReports(): Promise<number> {
  return prisma.report.count({ where: { status: 'OPEN' } });
}

export async function messagesPerDay(since: Date) {
  return prisma.$queryRaw<Array<{ day: Date; count: bigint }>>`
    SELECT date_trunc('day', "createdAt") AS day, COUNT(*) AS count
    FROM "messages"
    WHERE "createdAt" >= ${since}
    GROUP BY 1
    ORDER BY 1
  `;
}

export async function callsPerDay(since: Date) {
  return prisma.$queryRaw<Array<{ day: Date; count: bigint }>>`
    SELECT date_trunc('day', "startedAt") AS day, COUNT(*) AS count
    FROM "calls"
    WHERE "startedAt" >= ${since}
    GROUP BY 1
    ORDER BY 1
  `;
}
