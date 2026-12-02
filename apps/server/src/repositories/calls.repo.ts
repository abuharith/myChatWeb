import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { callInclude, messageInclude } from '../services/dto';

export async function findById(id: string) {
  return prisma.call.findUnique({ where: { id }, include: callInclude });
}

export async function findMessageByCallId(callId: string) {
  const call = await prisma.call.findUnique({
    where: { id: callId },
    select: { messageId: true },
  });
  if (!call?.messageId) return null;
  return prisma.message.findUnique({
    where: { id: call.messageId },
    include: messageInclude,
  });
}

export async function findLive(conversationId: string) {
  return prisma.call.findFirst({
    where: { conversationId, status: { in: ['RINGING', 'ACTIVE'] } },
    include: callInclude,
  });
}

export async function listForUser(
  userId: string,
  options: { before?: string; limit: number },
) {
  const rows = await prisma.call.findMany({
    where: { participants: { some: { userId } } },
    include: callInclude,
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    take: options.limit + 1,
    ...(options.before ? { cursor: { id: options.before }, skip: 1 } : {}),
  });

  const hasMore = rows.length > options.limit;
  return { rows: rows.slice(0, options.limit), hasMore };
}

export interface NewCall {
  id: string;
  conversationId: string;
  initiatorId: string;
  kind: 'AUDIO' | 'VIDEO';
  scope: 'DIRECT' | 'GROUP';
  sfuRoom: string | null;
  ringExpiresAt: Date;
  calleeIds: string[];
}

/**
 * Creates the call, its participants and the `CALL` timeline message together,
 * so history and the chat cannot disagree about a call that never happened.
 */
export async function create(data: NewCall) {
  return prisma.$transaction(async (tx) => {
    const startedAt = new Date();
    const call = await tx.call.create({
      data: {
        id: data.id,
        conversationId: data.conversationId,
        initiatorId: data.initiatorId,
        kind: data.kind,
        scope: data.scope,
        status: 'RINGING',
        sfuRoom: data.sfuRoom,
        ringExpiresAt: data.ringExpiresAt,
        participants: {
          create: [
            { userId: data.initiatorId, state: 'JOINED', joinedAt: startedAt },
            ...data.calleeIds.map((userId) => ({ userId, state: 'RINGING' as const })),
          ],
        },
      },
      include: callInclude,
    });

    const message = await tx.message.create({
      data: {
        conversationId: data.conversationId,
        senderId: data.initiatorId,
        clientId: randomUUID(),
        type: 'CALL',
        body: null,
        call: { connect: { id: call.id } },
        receipts: {
          create: data.calleeIds.map((userId) => ({ userId, state: 'SENT' as const })),
        },
      },
      include: messageInclude,
    });

    await tx.conversation.update({
      where: { id: data.conversationId },
      data: { lastMessageAt: message.createdAt, lastMessageId: message.id },
    });

    return { call, message };
  });
}
