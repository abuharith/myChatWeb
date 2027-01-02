import type { Prisma } from '../generated/prisma/client';
import type {
  AttachmentKind,
  DeleteMessageInput,
  MessageDTO,
  MessageSearchPage,
  MessageSearchQuery,
  SendMessageInput,
  StarredMessageDTO,
  StarredMessagesPage,
  StarredQuery,
} from '@voidlink/shared';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import {
  emitMessage,
  emitMessageDeleted,
  emitMessageDeletedToUser,
  emitMessageRestored,
  emitMessageStarredToUser,
  emitMessageUpdate,
} from '../lib/realtime';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { purgeMessageAttachments } from './media-lifecycle.service';
import {
  createMessage,
  findByClientId,
  findMessage,
  searchMessages,
} from '../repositories/messages.repo';
import {
  decodeSearchCursor,
  encodeSearchCursor,
  extractTerms,
  headlineOptions,
  toPrefixTsQuery,
  type SearchCursor,
} from '../lib/search';
import { blockedIdsFor, findBlockBetween } from '../repositories/users.repo';
import { isContact } from '../repositories/contacts.repo';
import { messagePolicy } from '../repositories/settings.repo';
import {
  isParticipant,
  getParticipantIds,
  unarchiveOnNewMessage,
} from './conversation.service';
import { messageInclude, toMessage, userSummarySelect } from './dto';
import { scheduleNewMessagePush } from './message-push.service';
import { removeLinkPreview as removeLinkPreviewRecord, scheduleLinkPreviews } from './link-preview.service';

export interface SendResult {
  message: MessageDTO;
  duplicate: boolean;
}

export async function send(userId: string, input: SendMessageInput): Promise<SendResult> {
  const allowed = await isParticipant(input.conversationId, userId);
  if (!allowed) throw forbidden('You are not part of this conversation');

  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, deletedAt: null },
    select: { id: true, type: true },
  });
  if (!conversation) throw notFound('Conversation not found');

  // The client id is the idempotency key: a replay returns the stored message
  // before attachment checks run, so an offline media send can be retried
  // safely after the first copy already claimed its attachment. Another
  // account reusing the same id is refused rather than shown someone else's row.
  const existing = await findByClientId(input.conversationId, input.clientId);
  if (existing) {
    if (existing.senderId !== userId) throw conflict('That client id is already in use');
    return { message: toMessage(existing, userId), duplicate: true };
  }

  if (conversation.type === 'DIRECT') {
    const recipients = (await getParticipantIds(conversation.id)).filter(
      (id) => id !== userId,
    );
    const other = recipients[0];
    if (other) {
      const block = await findBlockBetween(userId, other);
      if (block) {
        throw forbidden(
          block.blockerId === userId
            ? 'Unblock this account to send messages'
            : 'You cannot message this account',
        );
      }

      // The recipient's privacy choice is enforced here, on the server.
      const policy = await messagePolicy(other);
      if (policy === 'NOBODY') {
        throw forbidden('This account is not taking messages');
      }
      if (policy === 'CONTACTS' && !(await isContact(other, userId))) {
        throw forbidden('This account only takes messages from contacts');
      }
    }
  }

  if (input.replyToId) {
    const reply = await prisma.message.findFirst({
      where: { id: input.replyToId, conversationId: input.conversationId },
      select: { id: true },
    });
    if (!reply) throw notFound('The message you replied to no longer exists');
  }

  const attachmentIds = [...new Set(input.attachmentIds)];
  let uploaded: Array<{ id: string; kind: AttachmentKind; messageId: string | null }> = [];

  if (attachmentIds.length > 0) {
    const rows = await prisma.attachment.findMany({
      where: { id: { in: attachmentIds } },
      include: { upload: { select: { userId: true, status: true } } },
    });
    if (rows.length !== attachmentIds.length) {
      throw badRequest('One or more attachments are unavailable');
    }

    const byId = new Map(rows.map((row) => [row.id, row]));
    uploaded = attachmentIds.map((id) => byId.get(id)!);

    for (const attachment of uploaded) {
      if (attachment.messageId) throw conflict('That attachment was already sent');
      if (attachment.kind === 'VOICE' && input.viewOnce) {
        throw badRequest('Only photos and videos can be view-once');
      }
    }

    // Ownership is checked through the upload row, never the attachment id alone.
    const ownership = await prisma.upload.findMany({
      where: { attachment: { id: { in: attachmentIds } } },
      select: { userId: true, status: true, attachment: { select: { id: true } } },
    });
    for (const row of ownership) {
      if (row.userId !== userId) throw forbidden('You can only send your own uploads');
      if (row.status !== 'READY') throw badRequest('Finish the upload before sending it');
    }

    if (input.viewOnce) {
      const kind = uploaded[0]?.kind;
      if (uploaded.length !== 1 || (kind !== 'IMAGE' && kind !== 'VIDEO')) {
        throw badRequest('View-once messages carry exactly one photo or video');
      }
    }
  }

  const derivedType =
    input.type === 'TEXT' && uploaded.length > 0
      ? (
          {
            IMAGE: 'IMAGE',
            VIDEO: 'VIDEO',
            AUDIO: 'AUDIO',
            VOICE: 'VOICE',
            FILE: 'FILE',
          } as const
        )[uploaded[0]!.kind]
      : input.type;

  const recipientIds = await getParticipantIds(input.conversationId);

  const { row, duplicate } = await createMessage({
    conversationId: input.conversationId,
    senderId: userId,
    clientId: input.clientId,
    type: derivedType,
    body: input.body,
    replyToId: input.replyToId,
    encrypted: input.encrypted,
    recipientIds,
    attachmentIds,
    viewOnce: input.viewOnce,
  });
  if (row.senderId !== userId) throw conflict('That client id is already in use');

  const message = toMessage(row, userId);
  if (!duplicate) {
    // A new message brings an archived chat back for every member who is not muted.
    await unarchiveOnNewMessage(input.conversationId);
    emitMessage(input.conversationId, message, { group: conversation.type === 'GROUP' });
    // A retried client id is the same message, so it must not alert twice. Push
    // goes to a queue: the send answers now, and a push problem or a slow push
    // service never delays or fails it.
    scheduleNewMessagePush(message, recipientIds);
    if (derivedType === 'TEXT' && !input.encrypted) {
      scheduleLinkPreviews(message.id);
    }
  }

  return { message, duplicate };
}

/**
 * `GET /v1/messages/search`: full-text hits across the caller's conversations.
 * The cursor is the exact `(rank, seq)` of the last hit, so the next page starts
 * after it even when many messages share a rank.
 */
export async function search(
  userId: string,
  query: MessageSearchQuery,
): Promise<MessageSearchPage> {
  const terms = toPrefixTsQuery(query.q);
  if (!terms) return { hits: [], hasMore: false, nextCursor: null };

  let cursor: SearchCursor | undefined;
  if (query.cursor) {
    const decoded = decodeSearchCursor(query.cursor);
    if (!decoded) throw badRequest('Invalid search cursor');
    cursor = decoded;
  }

  const { hits, hasMore } = await searchMessages({
    terms,
    matchTerms: extractTerms(query.q),
    headlineOptions,
    userId,
    conversationId: query.conversationId,
    cursor,
    limit: query.limit,
  });

  const last = hits.at(-1);
  const blocked = await blockedIdsFor(userId);
  return {
    hits: hits.map((hit) => ({
      message: toMessage(hit.row, userId, blocked),
      snippet: hit.snippet,
    })),
    hasMore,
    nextCursor:
      hasMore && last
        ? encodeSearchCursor({ rank: Number(last.rank), seq: BigInt(last.seq) })
        : null,
  };
}

/**
 * Rewrites the text of the caller's own TEXT message. The old body is kept in
 * `MessageEdit`, and `editedAt` marks the bubble as edited. The whole
 * conversation receives the refreshed `MessageDTO` as `message:update`.
 */
export async function edit(
  userId: string,
  messageId: string,
  body: string,
): Promise<MessageDTO> {
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      body: true,
      senderId: true,
      type: true,
      encrypted: true,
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

  // An outsider learns nothing about the message: the same 404 as a missing id.
  const participants = message.conversation.participants.map((row) => row.userId);
  if (!participants.includes(userId)) throw notFound('Message not found');

  if (message.senderId !== userId) {
    throw forbidden('Only the sender can edit this message');
  }
  if (message.deletedForEveryone || message.deletedAt) {
    throw badRequest('Deleted messages cannot be edited');
  }
  if (message.encrypted) {
    throw badRequest('Encrypted messages cannot be edited');
  }
  if (message.type !== 'TEXT') {
    throw badRequest('Only text messages can be edited');
  }

  if (message.conversation.type === 'DIRECT') {
    const other = participants.find((id) => id !== userId);
    if (other) {
      const block = await findBlockBetween(userId, other);
      if (block) {
        throw forbidden(
          block.blockerId === userId
            ? 'Unblock this account to edit messages'
            : 'You cannot edit messages in this chat',
        );
      }
    }
  }

  const editedAt = new Date();
  await prisma.$transaction([
    prisma.messageEdit.create({
      data: { messageId, editorId: userId, previousBody: message.body },
    }),
    prisma.message.update({
      where: { id: messageId },
      data: { body, editedAt },
    }),
    // Previews belong to the old text; the new text fetches its own.
    prisma.linkPreview.deleteMany({ where: { messageId } }),
  ]);

  const row = await findMessage(messageId);
  if (!row) throw notFound('Message not found');
  const updated = toMessage(row, userId);
  emitMessageUpdate(updated, { group: message.conversation.type === 'GROUP' });
  scheduleLinkPreviews(messageId);
  return updated;
}

/** Types that may be copied into another chat by a forward. */
const FORWARDABLE_TYPES = ['TEXT', 'IMAGE', 'VIDEO', 'AUDIO', 'VOICE', 'FILE'] as const;
const FORWARDABLE = new Set<string>(FORWARDABLE_TYPES);

/** Most pinned messages one chat can keep at once. */
export const MAX_PINS_PER_CONVERSATION = 50;

export interface ForwardResult {
  messages: MessageDTO[];
}

/**
 * Copies a message into one or more other chats the caller is in. The copy
 * keeps the body and attachments (new attachment rows on the same stored
 * files), drops replies, reactions, receipts, edits and pins, and records
 * `forwardedFromId`. Each target room gets `message:new`.
 */
export async function forward(
  userId: string,
  messageId: string,
  conversationIds: string[],
): Promise<ForwardResult> {
  const source = await prisma.message.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      type: true,
      body: true,
      encrypted: true,
      viewOnce: true,
      deletedForEveryone: true,
      deletedAt: true,
      hides: { where: { userId }, select: { userId: true } },
      attachments: {
        select: {
          kind: true,
          storageKey: true,
          bucket: true,
          mimeType: true,
          sizeBytes: true,
          checksum: true,
          width: true,
          height: true,
          durationMs: true,
          thumbnailKey: true,
          blurhash: true,
          waveform: true,
          caption: true,
          transcodeKey: true,
          scanStatus: true,
          viewOnce: true,
        },
      },
      conversation: {
        select: { participants: { where: { leftAt: null }, select: { userId: true } } },
      },
    },
  });
  // A hidden, missing or foreign message looks the same to an outsider.
  if (
    !source ||
    source.hides.length > 0 ||
    !source.conversation.participants.some((row) => row.userId === userId)
  ) {
    throw notFound('Message not found');
  }
  if (source.deletedForEveryone || source.deletedAt) {
    throw badRequest('Deleted messages cannot be forwarded');
  }
  if (source.encrypted) {
    throw badRequest('Encrypted messages cannot be forwarded');
  }
  if (source.viewOnce || source.attachments.some((attachment) => attachment.viewOnce)) {
    throw badRequest('View-once messages cannot be forwarded');
  }
  if (!FORWARDABLE.has(source.type)) {
    throw badRequest('This message cannot be forwarded');
  }

  const targets = await prisma.conversation.findMany({
    where: { id: { in: conversationIds }, deletedAt: null },
    select: {
      id: true,
      type: true,
      participants: { where: { leftAt: null }, select: { userId: true } },
    },
  });
  if (targets.length !== conversationIds.length) {
    throw notFound('Conversation not found');
  }
  const targetById = new Map(targets.map((row) => [row.id, row]));

  // Check every target before writing anything, so one refusal sends nothing.
  for (const targetId of conversationIds) {
    const target = targetById.get(targetId)!;
    const members = target.participants.map((row) => row.userId);
    if (!members.includes(userId)) throw forbidden('You are not part of this conversation');

    if (target.type === 'DIRECT') {
      const other = members.find((id) => id !== userId);
      if (other) {
        const block = await findBlockBetween(userId, other);
        if (block) {
          throw forbidden(
            block.blockerId === userId
              ? 'Unblock this account to forward messages'
              : 'You cannot forward messages to this account',
          );
        }
        const policy = await messagePolicy(other);
        if (policy === 'NOBODY') {
          throw forbidden('This account is not taking messages');
        }
        if (policy === 'CONTACTS' && !(await isContact(other, userId))) {
          throw forbidden('This account only takes messages from contacts');
        }
      }
    }
  }

  const rows = await prisma.$transaction(async (tx) => {
    const created = [];
    for (const targetId of conversationIds) {
      const target = targetById.get(targetId)!;
      const recipients = target.participants
        .map((row) => row.userId)
        .filter((id) => id !== userId);
      const row = await tx.message.create({
        data: {
          conversationId: targetId,
          senderId: userId,
          clientId: crypto.randomUUID(),
          type: source.type,
          body: source.body,
          encrypted: false,
          forwardedFromId: source.id,
          viewOnce: false,
          receipts: {
            create: recipients.map((id) => ({ userId: id, state: 'SENT' as const })),
          },
          attachments: {
            create: source.attachments.map((attachment) => ({
              kind: attachment.kind,
              storageKey: attachment.storageKey,
              bucket: attachment.bucket,
              mimeType: attachment.mimeType,
              sizeBytes: attachment.sizeBytes,
              checksum: attachment.checksum,
              width: attachment.width,
              height: attachment.height,
              durationMs: attachment.durationMs,
              thumbnailKey: attachment.thumbnailKey,
              blurhash: attachment.blurhash,
              waveform: (attachment.waveform ?? undefined) as Prisma.InputJsonValue | undefined,
              caption: attachment.caption,
              transcodeKey: attachment.transcodeKey,
              scanStatus: attachment.scanStatus,
              viewOnce: false,
              openedAt: null,
            })),
          },
        },
        include: messageInclude,
      });
      await tx.conversation.update({
        where: { id: targetId },
        data: { lastMessageAt: row.createdAt, lastMessageId: row.id },
      });
      created.push(row);
    }
    return created;
  });

  const messages = rows.map((row) => toMessage(row, userId));
  for (const message of messages) {
    const target = targetById.get(message.conversationId);
    await unarchiveOnNewMessage(message.conversationId);
    emitMessage(message.conversationId, message, { group: target?.type === 'GROUP' });
    if (message.type === 'TEXT') scheduleLinkPreviews(message.id);
  }
  return { messages };
}

/**
 * Removes the link preview cards from the sender's own message (WP-F F4).
 */
export function removeLinkPreview(userId: string, messageId: string): Promise<MessageDTO> {
  return removeLinkPreviewRecord(userId, messageId);
}

/**
 * Pins or unpins a message for the whole chat. Any member can do both. Pins
 * are shared, so the whole conversation receives the refreshed `MessageDTO`
 * as `message:update`. Unpinning an unpinned message is a no-op.
 */
export async function pin(
  userId: string,
  messageId: string,
  pinned: boolean,
): Promise<MessageDTO> {
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      conversationId: true,
      type: true,
      encrypted: true,
      viewOnce: true,
      deletedForEveryone: true,
      deletedAt: true,
      pinnedAt: true,
      hides: { where: { userId }, select: { userId: true } },
      conversation: {
        select: {
          type: true,
          participants: {
            where: { leftAt: null },
            select: { userId: true, role: true },
          },
        },
      },
    },
  });
  const mine = message?.conversation.participants.find((row) => row.userId === userId);
  // A hidden, missing or foreign message looks the same to an outsider.
  if (!message || message.hides.length > 0 || !mine) {
    throw notFound('Message not found');
  }
  // Groups keep pinning for their owner and admins; direct chats stay open.
  if (message.conversation.type === 'GROUP' && mine.role === 'MEMBER') {
    throw forbidden('Only group admins can pin messages');
  }

  if (pinned) {
    if (message.deletedForEveryone || message.deletedAt) {
      throw badRequest('Deleted messages cannot be pinned');
    }
    if (message.encrypted) {
      throw badRequest('Encrypted messages cannot be pinned');
    }
    if (message.viewOnce) {
      throw badRequest('View-once messages cannot be pinned');
    }
    if (!FORWARDABLE.has(message.type)) {
      throw badRequest('This message cannot be pinned');
    }
    if (!message.pinnedAt) {
      const count = await prisma.message.count({
        where: {
          conversationId: message.conversationId,
          pinnedAt: { not: null },
          deletedForEveryone: false,
        },
      });
      if (count >= MAX_PINS_PER_CONVERSATION) {
        throw badRequest('Unpin a message first: this chat has 50 pins');
      }
      await prisma.message.update({
        where: { id: messageId },
        data: { pinnedAt: new Date(), pinnedById: userId },
      });
    }
  } else if (message.pinnedAt) {
    await prisma.message.update({
      where: { id: messageId },
      data: { pinnedAt: null, pinnedById: null },
    });
  }

  const row = await findMessage(messageId);
  if (!row) throw notFound('Message not found');
  const blocked = await blockedIdsFor(userId);
  const updated = toMessage(row, userId, blocked);
  emitMessageUpdate(updated, { group: message.conversation.type === 'GROUP' });
  return updated;
}

export interface PinnedResult {
  messages: MessageDTO[];
}

/**
 * Stars or unstars a message for the caller only. The star is private: no
 * other member sees it, and only the caller's own tabs get `message:starred`.
 */
export async function star(
  userId: string,
  messageId: string,
  starred: boolean,
): Promise<MessageDTO> {
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      conversationId: true,
      type: true,
      encrypted: true,
      viewOnce: true,
      deletedForEveryone: true,
      deletedAt: true,
      hides: { where: { userId }, select: { userId: true } },
      conversation: {
        select: {
          participants: {
            where: { leftAt: null },
            select: { userId: true },
          },
        },
      },
    },
  });
  const member = message?.conversation.participants.some((row) => row.userId === userId);
  // A hidden, missing or foreign message looks the same to an outsider.
  if (!message || !member || message.hides.length > 0) {
    throw notFound('Message not found');
  }

  if (starred) {
    if (message.deletedForEveryone || message.deletedAt) {
      throw badRequest('Deleted messages cannot be starred');
    }
    if (message.encrypted) {
      throw badRequest('Encrypted messages cannot be starred');
    }
    if (message.viewOnce) {
      throw badRequest('View-once messages cannot be starred');
    }
    if (!FORWARDABLE.has(message.type)) {
      throw badRequest('This message cannot be starred');
    }
    await prisma.messageStar.upsert({
      where: { messageId_userId: { messageId, userId } },
      create: { messageId, userId },
      update: {},
    });
  } else {
    await prisma.messageStar.deleteMany({ where: { messageId, userId } });
  }

  const row = await findMessage(messageId);
  if (!row) throw notFound('Message not found');
  const blocked = await blockedIdsFor(userId);
  const updated = toMessage(row, userId, blocked);
  emitMessageStarredToUser(userId, {
    messageId,
    conversationId: message.conversationId,
    starred: Boolean(updated.starred),
  });
  return updated;
}

/** Names the chat a starred message came from, as that viewer sees it. */
function starredConversationName(
  conversation: {
    type: 'DIRECT' | 'GROUP';
    title: string | null;
    participants: Array<{ userId: string; user: { displayName: string } }>;
  },
  viewerId: string,
): string {
  const title = conversation.title?.trim();
  if (title) return title;
  if (conversation.type === 'GROUP') return 'Group chat';
  const other = conversation.participants.find((row) => row.userId !== viewerId);
  return other?.user.displayName ?? 'Direct chat';
}

/**
 * Lists the caller's starred messages, newest star first, with the chat name
 * and the ids the client needs for jump-to-message. Tombstones, view-once,
 * encrypted, unstarrable types, hidden messages and blocked senders are left
 * out, the same rules as the pinned list.
 */
export async function listStarred(
  userId: string,
  query: StarredQuery,
): Promise<StarredMessagesPage> {
  const blocked = await blockedIdsFor(userId);
  const rows = await prisma.messageStar.findMany({
    where: {
      userId,
      message: {
        deletedForEveryone: false,
        deletedAt: null,
        viewOnce: false,
        encrypted: false,
        type: { in: [...FORWARDABLE_TYPES] },
        hides: { none: { userId } },
        ...(blocked.size > 0 ? { senderId: { notIn: [...blocked] } } : {}),
        conversation: {
          deletedAt: null,
          participants: { some: { userId, leftAt: null } },
        },
      },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    include: {
      message: {
        include: {
          ...messageInclude,
          conversation: {
            select: {
              type: true,
              title: true,
              participants: {
                where: { leftAt: null },
                include: { user: { select: userSummarySelect } },
                orderBy: { joinedAt: 'asc' as const },
              },
            },
          },
        },
      },
    },
  });

  const hasMore = rows.length > query.limit;
  const page = rows.slice(0, query.limit);
  const items: StarredMessageDTO[] = page.map((row) => {
    const id = row.message.conversationId;
    return {
      message: toMessage(row.message, userId, blocked),
      conversationId: id,
      conversationName: starredConversationName(row.message.conversation, userId),
      conversationType: row.message.conversation.type,
      starredAt: row.createdAt.toISOString(),
    };
  });
  const last = page.at(-1);
  return {
    items,
    hasMore,
    nextCursor: hasMore && last ? last.id : null,
  };
}

/** Lists a chat's pins, newest pin first, for a member of that chat. */
export async function listPinned(
  userId: string,
  conversationId: string,
): Promise<PinnedResult> {
  if (!(await isParticipant(conversationId, userId))) {
    throw notFound('Conversation not found');
  }
  const blocked = await blockedIdsFor(userId);
  const rows = await prisma.message.findMany({
    where: {
      conversationId,
      pinnedAt: { not: null },
      deletedForEveryone: false,
      deletedAt: null,
      viewOnce: false,
      encrypted: false,
      type: { in: [...FORWARDABLE_TYPES] },
      hides: { none: { userId } },
      ...(blocked.size > 0 ? { senderId: { notIn: [...blocked] } } : {}),
    },
    orderBy: { pinnedAt: 'desc' },
    take: MAX_PINS_PER_CONVERSATION,
    include: messageInclude,
  });
  return { messages: rows.map((row) => toMessage(row, userId, blocked)) };
}

export interface DeleteResult {
  conversationId: string;
  messageId: string;
  scope: DeleteMessageInput['scope'];
  /** Tombstone for delete-for-everyone; null when the message was only hidden. */
  message: MessageDTO | null;
}

/**
 * Deletes a message for the caller only (`me`) or for the whole conversation
 * (`everyone`, sender only). Delete-for-everyone tombstones the row, which is
 * what makes the media sweep remove its attachments from object storage.
 */
export async function remove(
  userId: string,
  messageId: string,
  input: DeleteMessageInput,
): Promise<DeleteResult> {
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    include: {
      conversation: {
        include: { participants: { where: { leftAt: null }, select: { userId: true } } },
      },
    },
  });
  if (!message) throw notFound('Message not found');

  const participant = message.conversation.participants.some(
    (row) => row.userId === userId,
  );
  if (!participant) throw forbidden('You are not part of this conversation');

  if (input.scope === 'me') {
    await prisma.messageHide.upsert({
      where: { messageId_userId: { messageId, userId } },
      create: { messageId, userId },
      update: {},
    });
    const result: DeleteResult = {
      conversationId: message.conversationId,
      messageId,
      scope: 'me',
      message: null,
    };
    emitMessageDeletedToUser(userId, { ...result, deletedBy: userId });
    return result;
  }

  if (message.senderId !== userId) {
    throw forbidden('Only the sender can delete this message for everyone');
  }

  if (!message.deletedForEveryone) {
    await prisma.message.update({
      where: { id: messageId },
      data: {
        deletedForEveryone: true,
        deletedAt: new Date(),
        body: null,
        pinnedAt: null,
        pinnedById: null,
      },
    });
  }

  // Reclaim the objects now rather than waiting for the next sweep; anything
  // that fails here stays purgedAt-null and is retried by the sweep.
  try {
    await purgeMessageAttachments(messageId);
  } catch (error) {
    logger.warn('eager media purge failed; the sweep will retry', {
      messageId,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  const row = await findMessage(messageId);
  if (!row) throw notFound('Message not found');
  const tombstone = toMessage(row, userId);
  const result: DeleteResult = {
    conversationId: message.conversationId,
    messageId,
    scope: 'everyone',
    message: tombstone,
  };
  emitMessageDeleted(
    message.conversationId,
    { ...result, deletedBy: userId },
    { group: message.conversation.type === 'GROUP' },
  );
  return result;
}

/**
 * Undoes delete-for-me: drops this account's hide row and returns the full
 * message so every tab of the account can show it again. A message already
 * deleted for everyone has no content left to restore.
 */
export async function restore(userId: string, messageId: string): Promise<MessageDTO> {
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    include: {
      conversation: {
        include: { participants: { where: { leftAt: null }, select: { userId: true } } },
      },
    },
  });
  if (!message) throw notFound('Message not found');

  const participant = message.conversation.participants.some(
    (row) => row.userId === userId,
  );
  if (!participant) throw forbidden('You are not part of this conversation');
  if (message.deletedForEveryone) {
    throw badRequest('This message was deleted for everyone and cannot be restored');
  }

  await prisma.messageHide.deleteMany({ where: { messageId, userId } });
  const row = await findMessage(messageId);
  if (!row) throw notFound('Message not found');
  const blocked = await blockedIdsFor(userId);
  const restored = toMessage(row, userId, blocked);
  emitMessageRestored(userId, restored);
  return restored;
}

/**
 * Reveals one blocked sender's message to the blocker who tapped it. Any member
 * of the conversation may call it; a message hidden for the caller stays 404,
 * and a non-member learns nothing.
 */
export async function reveal(userId: string, messageId: string): Promise<MessageDTO> {
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    include: {
      ...messageInclude,
      hides: { where: { userId }, select: { userId: true } },
    },
  });
  if (!message || message.hides.length > 0) throw notFound('Message not found');
  const participant = await prisma.participant.findFirst({
    where: { conversationId: message.conversationId, userId, leftAt: null },
    select: { id: true },
  });
  if (!participant) throw notFound('Message not found');
  return toMessage(message, userId);
}
