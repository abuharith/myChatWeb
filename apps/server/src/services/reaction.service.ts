import { Prisma } from '../generated/prisma/client';
import type { ReactionSummaryDTO } from '@voidlink/shared';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { prisma } from '../lib/prisma';
import { emitReactionUpdated } from '../lib/realtime';
import { findBlockBetween } from '../repositories/users.repo';
import { groupReactions, reactionSelect } from './dto';

export interface ReactionResult {
  messageId: string;
  conversationId: string;
  reactions: ReactionSummaryDTO[];
}

async function loadReactions(messageId: string): Promise<ReactionSummaryDTO[]> {
  const rows = await prisma.reaction.findMany({
    where: { messageId },
    select: reactionSelect,
    orderBy: { createdAt: 'asc' },
  });
  return groupReactions(rows);
}

/**
 * Loads the message and checks that this user may react to it: the caller must
 * be in the conversation, the message must not be tombstoned, and a direct
 * chat must not be blocked in either direction.
 */
async function authorize(userId: string, messageId: string) {
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      conversationId: true,
      deletedForEveryone: true,
      deletedAt: true,
      conversation: {
        select: {
          type: true,
          participants: { where: { leftAt: null }, select: { userId: true } },
        },
      },
    },
  });
  if (!message) throw notFound('Message not found');

  const participants = message.conversation.participants.map((row) => row.userId);
  if (!participants.includes(userId)) throw forbidden('You are not part of this conversation');

  if (message.conversation.type === 'DIRECT') {
    const other = participants.find((id) => id !== userId);
    if (other) {
      const block = await findBlockBetween(userId, other);
      if (block) {
        throw forbidden(
          block.blockerId === userId
            ? 'Unblock this account to react'
            : 'You cannot react to this account',
        );
      }
    }
  }

  if (message.deletedForEveryone || message.deletedAt) {
    throw badRequest('Deleted messages cannot be reacted to');
  }

  return message;
}

async function broadcast(messageId: string, conversationId: string): Promise<ReactionResult> {
  const reactions = await loadReactions(messageId);
  emitReactionUpdated(conversationId, { messageId, conversationId, reactions });
  return { messageId, conversationId, reactions };
}

/** Adds the emoji for this user when absent, removes it when present. */
export async function toggle(
  userId: string,
  messageId: string,
  emoji: string,
): Promise<ReactionResult> {
  const message = await authorize(userId, messageId);
  const key = { messageId_userId_emoji: { messageId, userId, emoji } };

  const existing = await prisma.reaction.findUnique({
    where: key,
    select: { id: true },
  });

  if (existing) {
    await prisma.reaction.deleteMany({ where: { id: existing.id } });
  } else {
    try {
      await prisma.reaction.create({ data: { messageId, userId, emoji } });
    } catch (error) {
      // A double tap raced itself; the row this user wanted is already there.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
        throw error;
      }
    }
  }

  return broadcast(message.id, message.conversationId);
}

/** Removes the emoji for this user; removing one that is absent is a no-op. */
export async function remove(
  userId: string,
  messageId: string,
  emoji: string,
): Promise<ReactionResult> {
  const message = await authorize(userId, messageId);
  await prisma.reaction.deleteMany({ where: { messageId, userId, emoji } });
  return broadcast(message.id, message.conversationId);
}
