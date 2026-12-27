import type {
  AddContactInput,
  BlockUserInput,
  BlockedUserDTO,
  ContactDTO,
  ReportDTO,
  ReportUserInput,
  UpdateContactInput,
} from '@voidlink/shared';
import { badRequest, conflict, notFound } from '../lib/errors';
import { prisma } from '../lib/prisma';
import * as repo from '../repositories/contacts.repo';
import { findById as findUserById } from '../repositories/users.repo';
import { toUserSummary } from './dto';
import { invalidateAudience } from './presence.service';

function toContact(row: repo.ContactRow): ContactDTO {
  return {
    user: toUserSummary(row.contact),
    alias: row.alias,
    favorite: row.isFavorite,
    createdAt: row.createdAt.toISOString(),
  };
}

function toBlock(row: repo.BlockRow): BlockedUserDTO {
  return {
    user: toUserSummary(row.blocked),
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
  };
}

function toReport(row: repo.ReportRow): ReportDTO {
  return {
    id: row.id,
    reportedUser: row.reportedUser ? toUserSummary(row.reportedUser) : null,
    category: row.category,
    details: row.details,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

async function requireTarget(userId: string, targetId: string) {
  if (userId === targetId) throw badRequest('You cannot choose yourself');
  const target = await findUserById(targetId);
  if (!target || target.deletedAt || target.bannedAt) {
    throw notFound('That account does not exist');
  }
  return target;
}

/** Blocked accounts stay out of the list in both directions. */
export async function list(userId: string): Promise<ContactDTO[]> {
  const [rows, blocked] = await Promise.all([
    repo.listContacts(userId),
    repo.blockedWith(userId),
  ]);
  return rows.filter((row) => !blocked.has(row.contact.id)).map(toContact);
}

export async function add(userId: string, input: AddContactInput): Promise<ContactDTO> {
  await requireTarget(userId, input.userId);
  const blocked = await repo.blockedWith(userId);
  if (blocked.has(input.userId)) {
    throw conflict('Unblock this account before adding it');
  }
  return toContact(await repo.saveContact(userId, input.userId));
}

export async function update(
  userId: string,
  contactId: string,
  input: UpdateContactInput,
): Promise<ContactDTO> {
  const live = await prisma.contact.findFirst({
    where: { ownerId: userId, contactId, deletedAt: null },
    select: { id: true },
  });
  if (!live) throw notFound('Contact not found');

  const row = await repo.updateContact(userId, contactId, {
    ...(input.alias !== undefined ? { alias: input.alias } : {}),
    ...(input.favorite !== undefined ? { isFavorite: input.favorite } : {}),
  });
  if (!row) throw notFound('Contact not found');
  return toContact(row);
}

export async function remove(userId: string, contactId: string): Promise<void> {
  await repo.removeContact(userId, contactId);
}

export async function blocked(userId: string): Promise<BlockedUserDTO[]> {
  return (await repo.listBlocks(userId)).map(toBlock);
}

export async function block(
  userId: string,
  input: BlockUserInput,
): Promise<BlockedUserDTO> {
  await requireTarget(userId, input.userId);
  const row = await repo.saveBlock(userId, input.userId, input.reason ?? null);
  invalidateAudience(userId, input.userId);
  return toBlock(row);
}

export async function unblock(userId: string, blockedId: string): Promise<void> {
  await repo.removeBlock(userId, blockedId);
  invalidateAudience(userId, blockedId);
}

export async function report(userId: string, input: ReportUserInput): Promise<ReportDTO> {
  await requireTarget(userId, input.userId);
  return toReport(
    await repo.saveReport({
      reporterId: userId,
      reportedUserId: input.userId,
      category: input.category,
      details: input.details ?? null,
    }),
  );
}

export async function reports(userId: string): Promise<ReportDTO[]> {
  return (await repo.listReports(userId)).map(toReport);
}
