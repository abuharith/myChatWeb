import type { Prisma } from '../generated/prisma/client';
import { prisma } from '../lib/prisma';
import { userSummarySelect } from '../services/dto';

export async function findByIdentifier(identifier: string) {
  return prisma.user.findFirst({
    where: {
      deletedAt: null,
      OR: [{ email: identifier.toLowerCase() }, { username: identifier }],
    },
  });
}

export async function findById(id: string) {
  return prisma.user.findUnique({ where: { id } });
}

export async function createUser(
  data: {
    username: string;
    displayName: string;
    email: string;
    passwordHash: string;
    recoveryCodeHash: string;
  },
  client: Prisma.TransactionClient | typeof prisma = prisma,
) {
  return client.user.create({
    data: {
      ...data,
      settings: { create: {} },
    },
  });
}

export async function searchUsers(query: string, excludeId: string) {
  return prisma.user.findMany({
    where: {
      deletedAt: null,
      bannedAt: null,
      id: { not: excludeId },
      OR: [
        { username: { contains: query, mode: 'insensitive' } },
        { displayName: { contains: query, mode: 'insensitive' } },
      ],
    },
    select: userSummarySelect,
    take: 12,
    orderBy: { username: 'asc' },
  });
}

/** Usernames for a known set of ids, used to resolve `@mention` text. */
export async function findUsernamesByIds(ids: string[]) {
  if (ids.length === 0) return [];
  return prisma.user.findMany({
    where: { id: { in: ids }, deletedAt: null },
    select: { id: true, username: true },
  });
}

/** Users who share at least one conversation — the presence audience. */
export async function findConversationPartnerIds(userId: string): Promise<string[]> {
  const rows = await prisma.participant.findMany({
    where: { userId, leftAt: null },
    select: {
      conversation: {
        select: {
          participants: { where: { leftAt: null }, select: { userId: true } },
        },
      },
    },
  });

  const ids = new Set<string>();
  for (const row of rows) {
    for (const participant of row.conversation.participants) {
      if (participant.userId !== userId) ids.add(participant.userId);
    }
  }
  return [...ids];
}

export async function findBlockBetween(a: string, b: string) {
  return prisma.block.findFirst({
    where: {
      OR: [
        { blockerId: a, blockedId: b },
        { blockerId: b, blockedId: a },
      ],
    },
    select: { id: true, blockerId: true },
  });
}

/** Accounts this viewer blocked. One-way: the blocked account is not told. */
export async function blockedIdsFor(blockerId: string): Promise<Set<string>> {
  const rows = await prisma.block.findMany({
    where: { blockerId },
    select: { blockedId: true },
  });
  return new Set(rows.map((row) => row.blockedId));
}

export type UserWithSettings = Prisma.UserGetPayload<{ include: { settings: true } }>;
