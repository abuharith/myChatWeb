import { Prisma } from '../generated/prisma/client';
import { prisma } from '../lib/prisma';
import { SEARCH_HIGHLIGHT } from '@voidlink/shared';
import { highlightTerms, markSnippetTerms, type SearchCursor } from '../lib/search';
import { messageInclude, type MessageRow } from '../services/dto';

/**
 * One page of a conversation, always returned oldest-first. `before` pages
 * backwards, `after` pages forwards, and neither starts from the newest page.
 * `hasMore` describes the direction that was paged: older or newer messages.
 */
export async function pageMessages(
  conversationId: string,
  userId: string,
  options: { before?: string; after?: string; limit: number },
) {
  const rows = await prisma.message.findMany({
    where: {
      conversationId,
      hides: { none: { userId } },
      ...(options.after
        ? { seq: { gt: BigInt(options.after) } }
        : options.before
          ? { seq: { lt: BigInt(options.before) } }
          : {}),
    },
    include: messageInclude,
    orderBy: { seq: options.after ? 'asc' : 'desc' },
    take: options.limit + 1,
  });

  const hasMore = rows.length > options.limit;
  const page = rows.slice(0, options.limit);
  return { rows: options.after ? page : page.reverse(), hasMore };
}

export interface SearchMessageOptions {
  /** Lexeme-prefix tsquery built by `toPrefixTsQuery`. */
  terms: string;
  /** The words of the query, used to mark an accented snippet as well. */
  matchTerms: string[];
  headlineOptions: string;
  userId: string;
  conversationId?: string;
  cursor?: SearchCursor;
  limit: number;
}

export interface SearchMessageRow {
  row: MessageRow;
  rank: string;
  seq: string;
  snippet: string;
}

/**
 * Full-text search across the caller's conversations. The rank is compared as
 * `(rank, seq)` so equal ranks still paginate without skipping or repeating a
 * row, and every exclusion is applied in SQL where the GIN index can help.
 */
export async function searchMessages(options: SearchMessageOptions): Promise<{
  hits: SearchMessageRow[];
  hasMore: boolean;
}> {
  const conversationClause = options.conversationId
    ? Prisma.sql`AND m."conversationId" = ${options.conversationId}`
    : Prisma.sql``;
  const cursorClause = options.cursor
    ? Prisma.sql`AND (r.rank, r.seq) < (${options.cursor.rank}::real, ${options.cursor.seq}::bigint)`
    : Prisma.sql``;

  const rows = await prisma.$queryRaw<
    Array<{ id: string; seq: string; rank: string; snippet: string }>
  >`
    -- unaccent() folds the query the same way the trigger folds the stored
    -- body, so "cafe" finds "café".
    WITH q AS (
      SELECT to_tsquery('simple', unaccent('public.unaccent', ${options.terms})) AS query
    ),
    ranked AS (
      SELECT m.id, m.seq, voidlink_message_rank(q.query, m."searchVector") AS rank
      FROM messages m
      CROSS JOIN q
      WHERE m."searchVector" @@ q.query
        AND NOT m.encrypted
        AND NOT m."deletedForEveryone"
        AND m."deletedAt" IS NULL
        AND NOT m."viewOnce"
        AND (m."expiresAt" IS NULL OR m."expiresAt" > now())
        ${conversationClause}
        AND EXISTS (
          SELECT 1 FROM participants p
          WHERE p."conversationId" = m."conversationId"
            AND p."userId" = ${options.userId}
            AND p."leftAt" IS NULL
        )
        AND NOT EXISTS (
          SELECT 1 FROM message_hides h
          WHERE h."messageId" = m.id AND h."userId" = ${options.userId}
        )
        -- A blocked sender's messages are invisible to the blocker in search.
        AND NOT EXISTS (
          SELECT 1 FROM blocks bl
          WHERE bl."blockerId" = ${options.userId} AND bl."blockedId" = m."senderId"
        )
    )
    SELECT r.id, r.seq::text AS seq, r.rank::text AS rank,
           ts_headline('simple', coalesce(m.body, ''), q.query, ${options.headlineOptions}) AS snippet
    FROM ranked r
    JOIN messages m ON m.id = r.id
    CROSS JOIN q
    WHERE true
      ${cursorClause}
    ORDER BY r.rank DESC, r.seq DESC
    LIMIT ${options.limit + 1}
  `;

  const hasMore = rows.length > options.limit;
  const page = rows.slice(0, options.limit);
  if (page.length === 0) return { hits: [], hasMore: false };

  const messages = await prisma.message.findMany({
    where: { id: { in: page.map((row) => row.id) } },
    include: messageInclude,
  });
  const byId = new Map(messages.map((row) => [row.id, row]));

  const hits = page.flatMap((hit) => {
    const row = byId.get(hit.id);
    if (!row) return [];
    // ts_headline marks by prefix, so rewrite its markers with the same
    // whole-word rule. When it found nothing to mark (the query lost accents
    // the body kept), mark the body here instead.
    const snippet = hit.snippet.includes(SEARCH_HIGHLIGHT.open)
      ? markSnippetTerms(hit.snippet, options.matchTerms)
      : highlightTerms(row.body ?? '', options.matchTerms);
    return [{ row, rank: hit.rank, seq: hit.seq, snippet }];
  });

  return { hits, hasMore };
}

export interface CreateMessageData {
  conversationId: string;
  senderId: string;
  clientId: string;
  type: 'TEXT' | 'IMAGE' | 'VIDEO' | 'AUDIO' | 'VOICE' | 'FILE';
  body: string;
  replyToId?: string;
  encrypted: boolean;
  recipientIds: string[];
  attachmentIds: string[];
  viewOnce: boolean;
}

/**
 * Idempotent create: the unique (conversationId, clientId) pair makes offline
 * queue replays and double socket emits produce exactly one row.
 */
export async function createMessage(data: CreateMessageData) {
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.message.findUnique({
        where: {
          conversationId_clientId: {
            conversationId: data.conversationId,
            clientId: data.clientId,
          },
        },
        include: messageInclude,
      });
      if (existing) return { row: existing, duplicate: true as const };

      if (data.viewOnce && data.attachmentIds.length > 0) {
        await tx.attachment.updateMany({
          where: { id: { in: data.attachmentIds }, messageId: null },
          data: { viewOnce: true },
        });
      }

      const message = await tx.message.create({
        data: {
          conversationId: data.conversationId,
          senderId: data.senderId,
          clientId: data.clientId,
          type: data.type,
          body: data.body,
          encrypted: data.encrypted,
          replyToId: data.replyToId ?? null,
          viewOnce: data.viewOnce,
          receipts: {
            create: data.recipientIds
              .filter((id) => id !== data.senderId)
              .map((userId) => ({ userId, state: 'SENT' as const })),
          },
          ...(data.attachmentIds.length > 0
            ? { attachments: { connect: data.attachmentIds.map((id) => ({ id })) } }
            : {}),
        },
        include: messageInclude,
      });

      await tx.conversation.update({
        where: { id: data.conversationId },
        data: { lastMessageAt: message.createdAt, lastMessageId: message.id },
      });

      return { row: message, duplicate: false as const };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const existing = await prisma.message.findUnique({
        where: {
          conversationId_clientId: {
            conversationId: data.conversationId,
            clientId: data.clientId,
          },
        },
        include: messageInclude,
      });
      if (existing) return { row: existing, duplicate: true as const };
    }
    throw error;
  }
}

/** A system note in the chat timeline: no sender, no receipts, no unread badge. */
export async function createSystemMessage(conversationId: string, body: string) {
  return prisma.$transaction(async (tx) => {
    const message = await tx.message.create({
      data: {
        conversationId,
        senderId: null,
        clientId: `system:${crypto.randomUUID()}`,
        type: 'SYSTEM',
        body,
        encrypted: false,
      },
      include: messageInclude,
    });
    await tx.conversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: message.createdAt, lastMessageId: message.id },
    });
    return message;
  });
}

export async function findMessage(id: string) {
  return prisma.message.findUnique({ where: { id }, include: messageInclude });
}

/** Idempotency lookup: one row per (conversationId, clientId). */
export async function findByClientId(conversationId: string, clientId: string) {
  return prisma.message.findUnique({
    where: { conversationId_clientId: { conversationId, clientId } },
    include: messageInclude,
  });
}

export async function markDelivered(conversationId: string, userId: string, messageIds: string[]) {
  const result = await prisma.messageReceipt.updateMany({
    where: {
      userId,
      messageId: { in: messageIds },
      state: 'SENT',
      message: { conversationId, senderId: { not: userId } },
    },
    data: { state: 'DELIVERED', deliveredAt: new Date() },
  });
  return result.count;
}

export async function markRead(conversationId: string, userId: string, messageIds?: string[]) {
  const where: Prisma.MessageReceiptWhereInput = {
    userId,
    state: { not: 'READ' },
    message: {
      conversationId,
      senderId: { not: userId },
      ...(messageIds && messageIds.length > 0 ? { id: { in: messageIds } } : {}),
    },
  };

  const pending = await prisma.messageReceipt.findMany({
    where,
    select: { messageId: true },
  });
  if (pending.length === 0) return [] as string[];

  const ids = pending.map((row) => row.messageId);
  await prisma.messageReceipt.updateMany({
    where: { userId, messageId: { in: ids } },
    data: { state: 'READ', readAt: new Date(), deliveredAt: new Date() },
  });
  return ids;
}
