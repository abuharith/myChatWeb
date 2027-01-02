import type { MessageType, Prisma } from '../generated/prisma/client';
import { prisma } from '../lib/prisma';
import { conversationInclude, messageInclude } from '../services/dto';

export async function listForUser(userId: string, archived = false) {
  return prisma.conversation.findMany({
    where: {
      deletedAt: null,
      participants: { some: { userId, leftAt: null, isArchived: archived } },
    },
    include: conversationInclude,
    orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
    take: 60,
  });
}

/**
 * Pins or unpins one member's chat. A pin runs in one transaction under a
 * per-account advisory lock, so two pins sent at the same moment cannot both
 * take the last free slot. Without the lock, the guarded UPDATE alone is not
 * enough: each statement could count the rows before the other one commits.
 * Returns false when the limit refused the pin.
 */
export async function setPinned(
  conversationId: string,
  userId: string,
  pinned: boolean,
  limit: number,
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    if (!pinned) {
      await tx.participant.updateMany({
        where: { conversationId, userId },
        data: { isPinned: false },
      });
      return true;
    }
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('voidlink_pins:' || ${userId}))::text`;
    const changed = await tx.$executeRaw`
      UPDATE "participants"
      SET "isPinned" = true
      WHERE "conversationId" = ${conversationId}
        AND "userId" = ${userId}
        AND "leftAt" IS NULL
        AND "isArchived" = false
        AND (
          SELECT COUNT(*) FROM "participants" p
          WHERE p."userId" = ${userId}
            AND p."leftAt" IS NULL
            AND p."isArchived" = false
            AND p."isPinned" = true
        ) < ${limit}
    `;
    return changed > 0;
  });
}

/** Archiving clears this member's pin; unarchiving only clears the flag. */
export async function setArchived(
  conversationId: string,
  userId: string,
  archived: boolean,
): Promise<void> {
  await prisma.participant.update({
    where: { conversationId_userId: { conversationId, userId } },
    data: archived ? { isArchived: true, isPinned: false } : { isArchived: false },
  });
}

/** "Mark as unread": the flag keeps one unread badge until the chat is read. */
export async function setMarkedUnread(
  conversationId: string,
  userId: string,
  marked: boolean,
): Promise<void> {
  await prisma.participant.update({
    where: { conversationId_userId: { conversationId, userId } },
    data: { markedUnread: marked },
  });
}

/**
 * Finds the caller's private "Saved messages" chat or creates it exactly once.
 * A per-account advisory lock serializes first open, so two taps cannot make
 * two saved chats; the second waits and gets the same row.
 */
export async function findOrCreateSaved(userId: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('voidlink_saved:' || ${userId}))::text`;
    const existing = await tx.conversation.findFirst({
      where: {
        type: 'DIRECT',
        deletedAt: null,
        participants: { some: { userId, leftAt: null }, every: { userId } },
      },
      include: conversationInclude,
      orderBy: { createdAt: 'asc' },
    });
    if (existing) return { row: existing, created: false as const };
    const row = await tx.conversation.create({
      data: {
        type: 'DIRECT',
        title: 'Saved messages',
        createdById: userId,
        memberCount: 1,
        participants: { create: [{ userId, role: 'OWNER' }] },
      },
      include: conversationInclude,
    });
    return { row, created: true as const };
  });
}

/**
 * A new message brings an archived chat back for every member who is not muted
 * right now. Returns the members whose flag changed, in one atomic statement.
 */
export async function unarchiveForNewMessage(
  conversationId: string,
  now = new Date(),
): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ userId: string }>>`
    UPDATE "participants"
    SET "isArchived" = false
    WHERE "conversationId" = ${conversationId}
      AND "leftAt" IS NULL
      AND "isArchived" = true
      AND ("mutedUntil" IS NULL OR "mutedUntil" <= ${now})
    RETURNING "userId"
  `;
  return rows.map((row) => row.userId);
}

export async function findParticipant(conversationId: string, userId: string) {
  return prisma.participant.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
    select: { id: true, role: true, leftAt: true },
  });
}

export async function participantIds(conversationId: string): Promise<string[]> {
  const rows = await prisma.participant.findMany({
    where: { conversationId, leftAt: null },
    select: { userId: true },
  });
  return rows.map((row) => row.userId);
}

export async function findByIdWithParticipants(conversationId: string) {
  return prisma.conversation.findFirst({
    where: { id: conversationId, deletedAt: null },
    include: conversationInclude,
  });
}

export async function findDirectBetween(a: string, b: string) {
  return prisma.conversation.findFirst({
    where: {
      type: 'DIRECT',
      deletedAt: null,
      AND: [
        { participants: { some: { userId: a, leftAt: null } } },
        { participants: { some: { userId: b, leftAt: null } } },
      ],
    },
    include: conversationInclude,
    orderBy: { createdAt: 'asc' },
  });
}

export async function createDirect(a: string, b: string) {
  return prisma.conversation.create({
    data: {
      type: 'DIRECT',
      createdById: a,
      memberCount: 2,
      participants: {
        create: [
          { userId: a, role: 'OWNER' },
          { userId: b, role: 'MEMBER' },
        ],
      },
    },
    include: conversationInclude,
  });
}

export async function createGroup(creatorId: string, title: string, memberIds: string[]) {
  const uniqueMembers = [...new Set(memberIds.filter((id) => id !== creatorId))];
  return prisma.conversation.create({
    data: {
      type: 'GROUP',
      title,
      createdById: creatorId,
      memberCount: uniqueMembers.length + 1,
      participants: {
        create: [
          { userId: creatorId, role: 'OWNER' },
          ...uniqueMembers.map((userId) => ({ userId, role: 'MEMBER' as const })),
        ],
      },
    },
    include: conversationInclude,
  });
}

export async function unreadCount(
  conversationId: string,
  userId: string,
  excludedSenderIds: string[] = [],
) {
  return prisma.message.count({
    where: {
      conversationId,
      senderId: { notIn: [userId, ...excludedSenderIds] },
      deletedForEveryone: false,
      hides: { none: { userId } },
      receipts: { some: { userId, state: { not: 'READ' } } },
    },
  });
}

export async function lastMessages(ids: string[]) {
  if (ids.length === 0) return [];
  return prisma.message.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      body: true,
      type: true,
      senderId: true,
      createdAt: true,
    },
  });
}

export async function preview(conversationId: string, userId: string) {
  const message = await prisma.message.findFirst({
    where: { conversationId, hides: { none: { userId } }, deletedForEveryone: false },
    orderBy: { seq: 'desc' },
    select: {
      body: true,
      type: true,
      senderId: true,
      createdAt: true,
      call: { select: { kind: true, status: true, durationSeconds: true } },
    },
  });
  return message;
}

export async function findLastMessageIdForUser(conversationId: string) {
  const message = await prisma.message.findFirst({
    where: { conversationId },
    orderBy: { seq: 'desc' },
    select: { id: true },
  });
  return message?.id ?? null;
}

export type ConversationWithParticipants = Prisma.ConversationGetPayload<{
  include: typeof conversationInclude;
}>;

export type PreviewMessage = {
  body: string | null;
  type: MessageType;
  senderId: string | null;
  createdAt: Date;
  call?: { kind: string; status: string; durationSeconds: number | null } | null;
};

export type MessageWithSender = Prisma.MessageGetPayload<{ include: typeof messageInclude }>;
