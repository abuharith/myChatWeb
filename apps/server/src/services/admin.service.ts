import { randomBytes, randomUUID } from 'node:crypto';
import { normalizeRecoveryCode } from '@voidlink/shared';
import type {
  AdminDayCount,
  AdminReportDTO,
  AdminReportQuery,
  AdminStatsDTO,
  AdminUserDTO,
  CreateSignupInviteInput,
  ModerationActionDTO,
  ModerationActionInput,
  SignupInviteDTO,
  SignupInviteState,
  UserRole,
} from '@voidlink/shared';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { hashPassword } from '../lib/password';
import { prisma } from '../lib/prisma';
import { disconnectUserSockets } from '../lib/realtime';
import { generateRecoveryCode } from '../lib/recovery';
import * as repo from '../repositories/admin.repo';
import * as notificationsRepo from '../repositories/notifications.repo';
import { toUserSummary } from './dto';

function toReport(row: repo.AdminReportRow): AdminReportDTO {
  return {
    id: row.id,
    status: row.status,
    category: row.category,
    details: row.details,
    createdAt: row.createdAt.toISOString(),
    reporter: toUserSummary(row.reporter),
    targetUser: row.reportedUser ? toUserSummary(row.reportedUser) : null,
    targetMessage: row.reportedMessage
      ? {
          id: row.reportedMessage.id,
          conversationId: row.reportedMessage.conversationId,
          body: row.reportedMessage.deletedForEveryone ? null : row.reportedMessage.body,
          createdAt: row.reportedMessage.createdAt.toISOString(),
          sender: row.reportedMessage.sender ? toUserSummary(row.reportedMessage.sender) : null,
        }
      : null,
    handledBy: row.handledBy ? toUserSummary(row.handledBy) : null,
    handledAt: row.handledAt ? row.handledAt.toISOString() : null,
    resolutionNote: row.resolutionNote,
  };
}

function toAction(row: repo.ModerationActionRow): ModerationActionDTO {
  return {
    id: row.id,
    action: row.action,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    actor: row.actor
      ? { id: row.actor.id, username: row.actor.username, displayName: row.actor.displayName }
      : null,
  };
}

function signupInviteState(row: repo.SignupInviteRow, now: Date): SignupInviteState {
  if (row.revokedAt) return 'REVOKED';
  if (row.expiresAt && row.expiresAt <= now) return 'EXPIRED';
  if (row.uses >= row.maxUses) return 'USED';
  return 'VALID';
}

function toSignupInviteDTO(row: repo.SignupInviteRow, now: Date): SignupInviteDTO {
  const state = signupInviteState(row, now);
  return {
    id: row.id,
    code: row.code,
    maxUses: row.maxUses,
    uses: row.uses,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    active: state === 'VALID',
    state,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy ? { id: row.createdBy.id, username: row.createdBy.username } : null,
  };
}

/** Sign-up codes for the admin screen, newest first. Only admins reach this. */
export async function listSignupInvites(): Promise<SignupInviteDTO[]> {
  const now = new Date();
  return (await repo.listSignupInvites()).map((row) => toSignupInviteDTO(row, now));
}

/**
 * Makes a random sign-up code (16 URL-safe characters, 96 random bits).
 * The code is returned once here, shown in the admin list, and never logged.
 */
export async function createSignupInvite(
  actorId: string,
  input: CreateSignupInviteInput,
): Promise<SignupInviteDTO> {
  const expiresAt = new Date(Date.now() + input.expiresInHours * 60 * 60 * 1000);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const code = randomBytes(12).toString('base64url');
    try {
      const row = await repo.createSignupInvite({
        code,
        createdById: actorId,
        maxUses: input.maxUses,
        expiresAt,
      });
      return toSignupInviteDTO(row, new Date());
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        (error as { code?: string }).code === 'P2002'
      ) {
        continue;
      }
      throw error;
    }
  }
  throw conflict('Could not make an invite code, try again');
}

export async function revokeSignupInvite(id: string): Promise<SignupInviteDTO> {
  const row = await repo.findSignupInviteById(id);
  if (!row) throw notFound('Invite code not found');
  const now = new Date();
  if (row.revokedAt) return toSignupInviteDTO(row, now);
  const updated = await repo.revokeSignupInvite(id, now);
  return toSignupInviteDTO(updated, now);
}

async function requireOpenReport(reportId: string) {
  const report = await repo.findReport(reportId);
  if (!report) throw notFound('Report not found');
  if (report.status === 'RESOLVED' || report.status === 'DISMISSED') {
    throw conflict('This report is already closed');
  }
  return report;
}

function noteOf(input: ModerationActionInput): string | null {
  const note = input.note?.trim();
  return note ? note : null;
}

export async function reports(query: AdminReportQuery): Promise<AdminReportDTO[]> {
  return (await repo.listReports(query.status, query.limit)).map(toReport);
}

export async function dismiss(
  actorId: string,
  reportId: string,
  input: ModerationActionInput,
): Promise<AdminReportDTO> {
  const report = await requireOpenReport(reportId);
  const note = noteOf(input);
  const resolved = await prisma.$transaction(async () => {
    await repo.closeReport(reportId, {
      status: 'DISMISSED',
      resolutionNote: note,
      handledById: actorId,
      handledAt: new Date(),
    });
    await repo.createAction({
      actorId,
      targetUserId: report.reportedUserId,
      action: 'DISMISS_REPORT',
      reason: note,
      metadata: { reportId },
    });
    return repo.findReport(reportId);
  });
  if (!resolved) throw notFound('Report not found');
  return toReport(resolved);
}

export async function warn(
  actorId: string,
  reportId: string,
  input: ModerationActionInput,
): Promise<AdminReportDTO> {
  const report = await requireOpenReport(reportId);
  if (!report.reportedUserId) throw badRequest('This report has no target account');
  const note = noteOf(input);
  const resolved = await prisma.$transaction(async () => {
    await repo.closeReport(reportId, {
      status: 'RESOLVED',
      resolutionNote: note,
      handledById: actorId,
      handledAt: new Date(),
    });
    await repo.createAction({
      actorId,
      targetUserId: report.reportedUserId,
      action: 'WARN',
      reason: note,
      metadata: { reportId },
    });
    return repo.findReport(reportId);
  });
  // The account sees the warning as a quiet system row; it carries no report id.
  await notificationsRepo.createMany([
    {
      id: randomUUID(),
      userId: report.reportedUserId,
      type: 'SYSTEM',
      payload: {
        title: 'A moderator sent you a warning',
        body: note ?? 'Please follow the community rules.',
      },
    },
  ]);
  if (!resolved) throw notFound('Report not found');
  return toReport(resolved);
}

export async function ban(
  actorId: string,
  reportId: string,
  input: ModerationActionInput,
): Promise<AdminReportDTO> {
  const report = await requireOpenReport(reportId);
  if (!report.reportedUserId) throw badRequest('This report has no target account');
  const target = await repo.findUserById(report.reportedUserId);
  if (!target) throw notFound('That account does not exist');
  if (target.role === 'ADMIN') throw forbidden('An admin cannot be banned here');
  if (report.reportedUserId === actorId) throw badRequest('You cannot ban yourself');
  if (target.bannedAt) throw conflict('That account is already banned');

  const note = noteOf(input);
  const reason = note ?? 'Banned by a moderator';
  const resolved = await prisma.$transaction(async () => {
    await repo.banUser(target.id, reason);
    await repo.revokeSessions(target.id);
    await repo.deletePushSubscriptions(target.id);
    await repo.closeReport(reportId, {
      status: 'RESOLVED',
      resolutionNote: note,
      handledById: actorId,
      handledAt: new Date(),
    });
    await repo.createAction({
      actorId,
      targetUserId: target.id,
      action: 'BAN',
      reason,
      metadata: { reportId },
    });
    return repo.findReport(reportId);
  });
  await disconnectUserSockets(target.id, 'banned');
  if (!resolved) throw notFound('Report not found');
  return toReport(resolved);
}

/**
 * Admin-assisted recovery: gives an account one new code (for example a
 * friend who lost theirs, or an account made before codes existed). The old
 * code stops working at once and the action goes in the log.
 */
export async function issueRecoveryCode(
  actorId: string,
  username: string,
): Promise<{ recoveryCode: string }> {
  const trimmed = username.trim();
  if (!trimmed) throw badRequest('Type a username');
  const user = await repo.findUserByUsername(trimmed);
  if (!user) throw notFound('No account has that username');
  if (user.bannedAt) throw badRequest('That account is banned');

  const recoveryCode = generateRecoveryCode();
  const recoveryCodeHash = await hashPassword(normalizeRecoveryCode(recoveryCode));
  await prisma.$transaction(async () => {
    await repo.setRecoveryCodeHash(user.id, recoveryCodeHash);
    await repo.createAction({
      actorId,
      targetUserId: user.id,
      action: 'RESET_RECOVERY',
      reason: 'Issued a new recovery code',
    });
  });
  return { recoveryCode };
}

export async function lookup(username: string): Promise<AdminUserDTO> {
  const trimmed = username.trim();
  if (!trimmed) throw badRequest('Type a username');
  const user = await repo.findUserByUsername(trimmed);
  if (!user) throw notFound('No account has that username');
  const [reportsAgainst, actions] = await Promise.all([
    repo.listReportsAgainstUser(user.id),
    repo.listActionsAgainstUser(user.id),
  ]);
  return {
    user: {
      ...toUserSummary(user),
      role: user.role as UserRole,
      bannedAt: user.bannedAt ? user.bannedAt.toISOString() : null,
      banReason: user.banReason,
      createdAt: user.createdAt.toISOString(),
    },
    reports: reportsAgainst.map(toReport),
    actions: actions.map(toAction),
  };
}

function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Seven UTC days ending today, with a zero for a quiet day. */
function weekDays(now: Date): string[] {
  const days: string[] = [];
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (let offset = 6; offset >= 0; offset -= 1) {
    days.push(utcDay(new Date(start - offset * 86_400_000)));
  }
  return days;
}

function fillWeek(
  days: string[],
  rows: Array<{ day: Date; count: bigint }>,
): AdminDayCount[] {
  const counts = new Map(rows.map((row) => [utcDay(row.day), Number(row.count)]));
  return days.map((day) => ({ day, count: counts.get(day) ?? 0 }));
}

export async function stats(): Promise<AdminStatsDTO> {
  const now = new Date();
  const days = weekDays(now);
  const since = new Date(`${days[0]}T00:00:00.000Z`);
  const [totalUsers, openReports, messages, calls] = await Promise.all([
    repo.countUsers(),
    repo.countOpenReports(),
    repo.messagesPerDay(since),
    repo.callsPerDay(since),
  ]);
  return {
    totalUsers,
    openReports,
    messagesPerDay: fillWeek(days, messages),
    callsPerDay: fillWeek(days, calls),
  };
}
