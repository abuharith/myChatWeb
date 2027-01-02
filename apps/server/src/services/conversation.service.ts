import type { CreateConversationInput, ConversationDTO, MessagePage } from '@voidlink/shared';
import { MAX_PINNED_CONVERSATIONS } from '@voidlink/shared';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { emitConversationToUser, emitConversationUpdate, emitReceipts } from '../lib/realtime';
import {
  createDirect,
  createGroup,
  findByIdWithParticipants,
  findDirectBetween,
  findOrCreateSaved,
  findParticipant,
  listForUser,
  participantIds,
  preview,
  setArchived as setArchivedRepo,
  setPinned as setPinnedRepo,
  setMarkedUnread as setMarkedUnreadRepo,
  unarchiveForNewMessage,
  unreadCount,
} from '../repositories/conversations.repo';
import {
  blockedIdsFor,
  findBlockBetween,
  findById as findUserById,
} from '../repositories/users.repo';
import {
  markDelivered as markDeliveredRepo,
  markRead as markReadRepo,
  pageMessages,
} from '../repositories/messages.repo';
import { prisma } from '../lib/prisma';
import { toConversation, toMessage } from './dto';
import { invalidateAudience } from './presence.service';
import { readReceiptsEnabled } from '../repositories/settings.repo';

/**
 * "Mark as unread" keeps at least one unread badge until the chat is opened,
 * even when every message was already read.
 */
function effectiveUnread(
  row: { participants: Array<{ userId: string; markedUnread: boolean }> },
  userId: string,
  count: number,
): number {
  const marked = row.participants.find((participant) => participant.userId === userId)?.markedUnread;
  return marked ? Math.max(count, 1) : count;
}

/** Pinned chats first; inside each group, the newest message first. */
function compareConversations(a: ConversationDTO, b: ConversationDTO): number {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  const aTime = a.lastMessageAt ? Date.parse(a.lastMessageAt) : 0;
  const bTime = b.lastMessageAt ? Date.parse(b.lastMessageAt) : 0;
  return bTime - aTime;
}

/** `archived` false gives the main list; true gives the chats this account hid. */
export async function list(userId: string, archived = false): Promise<ConversationDTO[]> {
  const [rows, blocked] = await Promise.all([
    listForUser(userId, archived),
    blockedIdsFor(userId),
  ]);
  const excluded = [...blocked];

  const conversations = await Promise.all(
    rows.map(async (row) => {
      const [count, last] = await Promise.all([
        unreadCount(row.id, userId, excluded),
        preview(row.id, userId),
      ]);
      return toConversation(row, userId, effectiveUnread(row, userId, count), last, blocked);
    }),
  );

  return conversations.sort(compareConversations);
}

/** The viewer's own active member row, or a refusal for a chat they left or never joined. */
async function activeMember(conversationId: string, userId: string) {
  const conversation = await ensureParticipant(conversationId, userId);
  const mine = conversation.participants.find((item) => item.userId === userId);
  if (!mine || mine.leftAt) throw forbidden('You are not part of this conversation');
  return mine;
}

async function ensureParticipant(conversationId: string, userId: string) {
  const conversation = await findByIdWithParticipants(conversationId);
  if (!conversation) throw notFound('Conversation not found');
  const participant = conversation.participants.find((item) => item.userId === userId);
  if (!participant) throw forbidden('You are not part of this conversation');
  return conversation;
}

export async function dtoFor(conversationId: string, viewerId: string): Promise<ConversationDTO> {
  const row = await findByIdWithParticipants(conversationId);
  if (!row) throw notFound('Conversation not found');
  const blocked = await blockedIdsFor(viewerId);
  const [count, last] = await Promise.all([
    unreadCount(row.id, viewerId, [...blocked]),
    preview(row.id, viewerId),
  ]);
  return toConversation(row, viewerId, effectiveUnread(row, viewerId, count), last, blocked);
}

export async function create(
  userId: string,
  input: CreateConversationInput,
): Promise<{ conversation: ConversationDTO; created: boolean }> {
  if (input.type === 'DIRECT') {
    if (input.participantId === userId) throw badRequest('You cannot message yourself');
    const target = await findUserById(input.participantId);
    if (!target || target.deletedAt) throw notFound('That account does not exist');

    const block = await findBlockBetween(userId, input.participantId);
    if (block) throw forbidden('You cannot message this account');

    const existing = await findDirectBetween(userId, input.participantId);
    if (existing) {
      const mine = existing.participants.find((item) => item.userId === userId);
      // Starting a chat again brings it back from this account's archive.
      if (mine?.isArchived) {
        await setArchivedRepo(existing.id, userId, false);
        const conversation = await dtoFor(existing.id, userId);
        emitConversationUpdate(userId, conversation);
        return { conversation, created: false };
      }
      return { conversation: await dtoFor(existing.id, userId), created: false };
    }

    const created = await createDirect(userId, input.participantId);
    invalidateAudience(userId, input.participantId);
    return { conversation: await dtoFor(created.id, userId), created: true };
  }

  const members = [...new Set(input.memberIds)];
  if (members.length === 0) throw badRequest('A group needs at least one other member');
  const found = await prisma.user.findMany({
    where: { id: { in: members }, deletedAt: null, bannedAt: null },
    select: { id: true },
  });
  if (found.length !== members.length) throw badRequest('Some members do not exist');

  // A block either way stops a new group from adding that person.
  const block = await prisma.block.findFirst({
    where: {
      OR: [
        { blockerId: userId, blockedId: { in: members } },
        { blockedId: userId, blockerId: { in: members } },
      ],
    },
    select: { id: true },
  });
  if (block) throw forbidden('You cannot add a blocked account to a group');

  const created = await createGroup(userId, input.title, members);
  invalidateAudience(userId, ...members);
  return { conversation: await dtoFor(created.id, userId), created: true };
}

/** Opens the caller's private "Saved messages" chat, creating it on first use. */
export async function openSaved(
  userId: string,
): Promise<{ conversation: ConversationDTO; created: boolean }> {
  const { row, created } = await findOrCreateSaved(userId);
  return { conversation: await dtoFor(row.id, userId), created };
}

/** Broadcast a freshly created conversation to every participant's private room. */
export async function announce(conversation: ConversationDTO): Promise<void> {
  for (const participant of conversation.participants) {
    const dto = await dtoFor(conversation.id, participant.id);
    emitConversationToUser(participant.id, dto);
  }
}

export async function messages(
  userId: string,
  conversationId: string,
  query: { before?: string; after?: string; limit: number },
): Promise<MessagePage> {
  await ensureParticipant(conversationId, userId);
  const [{ rows, hasMore }, blocked] = await Promise.all([
    pageMessages(conversationId, userId, query),
    blockedIdsFor(userId),
  ]);
  return {
    messages: rows.map((row) => toMessage(row, userId, blocked)),
    hasMore,
  };
}

export async function read(
  userId: string,
  conversationId: string,
  messageIds?: string[],
): Promise<{ conversationId: string; messageIds: string[] }> {
  await ensureParticipant(conversationId, userId);
  const ids = await markReadRepo(conversationId, userId, messageIds);

  // The reader's position is still stored; the others just never hear about it.
  if (ids.length > 0 && (await readReceiptsEnabled(userId))) {
    emitReceipts({ conversationId, userId, messageIds: ids, state: 'READ' });
  }

  const lastMessageId = await prisma.message
    .findFirst({ where: { conversationId }, orderBy: { seq: 'desc' }, select: { id: true } })
    .then((row) => row?.id ?? null);

  await prisma.participant.update({
    where: { conversationId_userId: { conversationId, userId } },
    // Reading clears a "mark as unread" flag as well.
    data: { lastReadAt: new Date(), lastReadMessageId: lastMessageId, markedUnread: false },
  });

  return { conversationId, messageIds: ids };
}

export async function delivered(
  userId: string,
  conversationId: string,
  messageIds: string[],
): Promise<{ conversationId: string; messageIds: string[] }> {
  await ensureParticipant(conversationId, userId);
  const count = await markDeliveredRepo(conversationId, userId, messageIds);
  if (count > 0) {
    emitReceipts({ conversationId, userId, messageIds, state: 'DELIVERED' });
    return { conversationId, messageIds };
  }
  return { conversationId, messageIds: [] };
}

export async function isParticipant(conversationId: string, userId: string): Promise<boolean> {
  const participant = await findParticipant(conversationId, userId);
  return Boolean(participant && !participant.leftAt);
}

/** Pins or unpins one chat for this account only; the chat is not shared. */
export async function setPinned(
  userId: string,
  conversationId: string,
  pinned: boolean,
): Promise<ConversationDTO> {
  const mine = await activeMember(conversationId, userId);
  if (pinned && mine.isArchived) throw badRequest('Unarchive this chat before you pin it');
  const saved = await setPinnedRepo(conversationId, userId, pinned, MAX_PINNED_CONVERSATIONS);
  if (!saved) {
    throw badRequest(`You can pin up to ${MAX_PINNED_CONVERSATIONS} chats. Unpin one first.`);
  }
  const dto = await dtoFor(conversationId, userId);
  emitConversationUpdate(userId, dto);
  return dto;
}

/** Marks a chat unread for this account, or clears the mark. */
export async function setUnread(
  userId: string,
  conversationId: string,
  unread: boolean,
): Promise<ConversationDTO> {
  await activeMember(conversationId, userId);
  await setMarkedUnreadRepo(conversationId, userId, unread);
  const dto = await dtoFor(conversationId, userId);
  emitConversationUpdate(userId, dto);
  return dto;
}

/** Hides a chat from this account's main list, or brings it back. */
export async function setArchived(
  userId: string,
  conversationId: string,
  archived: boolean,
): Promise<ConversationDTO> {
  await activeMember(conversationId, userId);
  await setArchivedRepo(conversationId, userId, archived);
  const dto = await dtoFor(conversationId, userId);
  emitConversationUpdate(userId, dto);
  return dto;
}

/**
 * A new message un-archives the chat for each member who is not muted. Each
 * changed account gets its own `conversation:update`, so an open tab moves the
 * chat back into the main list without a reload.
 */
export async function unarchiveOnNewMessage(conversationId: string): Promise<void> {
  const userIds = await unarchiveForNewMessage(conversationId);
  for (const userId of userIds) {
    emitConversationUpdate(userId, await dtoFor(conversationId, userId));
  }
}

export async function getParticipantIds(conversationId: string): Promise<string[]> {
  return participantIds(conversationId);
}

export async function get(conversationId: string, userId: string): Promise<ConversationDTO> {
  await ensureParticipant(conversationId, userId);
  return dtoFor(conversationId, userId);
}
