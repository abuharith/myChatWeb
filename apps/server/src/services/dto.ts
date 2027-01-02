import type { Attachment, Prisma } from '../generated/prisma/client';
import { REACTION_EMOJIS } from '@voidlink/shared';
import type {
  AttachmentDTO,
  AttachmentKind,
  CallDTO,
  CallEndReason,
  CallKind,
  CallScope,
  CallStatus,
  ConnectionQuality,
  ConversationDTO,
  MessageDTO,
  Presence,
  ReactionSummaryDTO,
  ReceiptState,
  UserSummaryDTO,
} from '@voidlink/shared';
import { linkPreviewImageUrl, mediaUrl } from '../lib/media-signing';

export const userSummarySelect = {
  id: true,
  username: true,
  displayName: true,
  avatarUrl: true,
  presence: true,
  lastSeenAt: true,
} satisfies Prisma.UserSelect;

export type UserSummaryRow = Prisma.UserGetPayload<{ select: typeof userSummarySelect }>;

export const messageInclude = {
  conversation: { select: { type: true } },
  sender: { select: userSummarySelect },
  replyTo: {
    select: {
      id: true,
      seq: true,
      senderId: true,
      type: true,
      body: true,
      deletedForEveryone: true,
      sender: { select: { displayName: true } },
    },
  },
  receipts: { select: { userId: true, state: true } },
  reactions: {
    select: {
      emoji: true,
      userId: true,
      user: { select: { id: true, displayName: true } },
    },
    orderBy: { createdAt: 'asc' as const },
  },
  attachments: true,
  linkPreviews: { where: { removedAt: null }, orderBy: { fetchedAt: 'asc' as const } },
  call: { select: { id: true, kind: true, status: true, endReason: true, durationSeconds: true } },
  stars: { select: { userId: true } },
} satisfies Prisma.MessageInclude;

export interface ReactionRow {
  emoji: string;
  userId: string;
  user: { id: string; displayName: string };
}

/** The select every reaction query uses, so summaries are grouped the same way. */
export const reactionSelect = {
  emoji: true,
  userId: true,
  user: { select: { id: true, displayName: true } },
} as const;

const paletteIndex = (emoji: string) => {
  const index = (REACTION_EMOJIS as readonly string[]).indexOf(emoji);
  return index === -1 ? REACTION_EMOJIS.length : index;
};

/** Groups reaction rows by emoji in palette order; users keep first-reacted order. */
export function groupReactions(rows: ReactionRow[]): ReactionSummaryDTO[] {
  const groups = new Map<string, ReactionRow[]>();
  for (const row of rows) {
    const list = groups.get(row.emoji);
    if (list) list.push(row);
    else groups.set(row.emoji, [row]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => paletteIndex(a) - paletteIndex(b))
    .map(([emoji, list]) => ({
      emoji,
      count: list.length,
      users: list.map((row) => ({ id: row.user.id, displayName: row.user.displayName })),
    }));
}

export type MessageRow = Prisma.MessageGetPayload<{ include: typeof messageInclude }>;

export const conversationInclude = {
  participants: {
    where: { leftAt: null },
    include: { user: { select: userSummarySelect } },
    orderBy: { joinedAt: 'asc' as const },
  },
  avatarAttachment: { select: { thumbnailKey: true } },
} satisfies Prisma.ConversationInclude;

export type ConversationRow = Prisma.ConversationGetPayload<{
  include: typeof conversationInclude;
}>;

export const callInclude = {
  participants: {
    include: { user: { select: { id: true, displayName: true, avatarUrl: true } } },
    orderBy: { invitedAt: 'asc' as const },
  },
} satisfies Prisma.CallInclude;

export type CallRow = Prisma.CallGetPayload<{ include: typeof callInclude }>;

export function toCall(row: CallRow): CallDTO {
  return {
    id: row.id,
    conversationId: row.conversationId,
    kind: row.kind as CallKind,
    scope: row.scope as CallScope,
    status: row.status as CallStatus,
    endReason: row.endReason as CallEndReason | null,
    transport: row.scope === 'GROUP' ? 'SFU' : 'P2P',
    initiatorId: row.initiatorId,
    participants: row.participants.map((participant) => ({
      userId: participant.userId,
      displayName: participant.user.displayName,
      avatarUrl: participant.user.avatarUrl,
      state: participant.state,
      isMuted: participant.isMuted,
      cameraOn: participant.cameraOn,
      screenSharing: participant.screenSharing,
      handRaisedAt: participant.handRaisedAt ? participant.handRaisedAt.toISOString() : null,
      connectionQuality: participant.connectionQuality as ConnectionQuality,
      joinedAt: participant.joinedAt ? participant.joinedAt.toISOString() : null,
      leftAt: participant.leftAt ? participant.leftAt.toISOString() : null,
      durationSeconds: participant.durationSeconds,
    })),
    startedAt: row.startedAt.toISOString(),
    answeredAt: row.answeredAt ? row.answeredAt.toISOString() : null,
    endedAt: row.endedAt ? row.endedAt.toISOString() : null,
    durationSeconds: row.durationSeconds,
    ringExpiresAt: row.ringExpiresAt ? row.ringExpiresAt.toISOString() : null,
  };
}

export function toUserSummary(row: UserSummaryRow): UserSummaryDTO {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    avatarUrl: row.avatarUrl,
    presence: row.presence as Presence,
    lastSeenAt: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
  };
}

function aggregateStatus(
  receipts: Array<{ userId: string; state: ReceiptState }>,
  viewerId: string,
): 'SENT' | 'DELIVERED' | 'READ' | null {
  const others = receipts.filter((receipt) => receipt.userId !== viewerId);
  if (others.length === 0) return 'SENT';
  if (others.every((receipt) => receipt.state === 'READ')) return 'READ';
  if (others.every((receipt) => receipt.state === 'READ' || receipt.state === 'DELIVERED')) {
    return 'DELIVERED';
  }
  return 'SENT';
}

export function toAttachmentDTO(row: Attachment): AttachmentDTO {
  const purged = Boolean(row.purgedAt);
  return {
    id: row.id,
    kind: row.kind as AttachmentKind,
    mimeType: row.mimeType,
    sizeBytes: Number(row.sizeBytes),
    width: row.width,
    height: row.height,
    durationMs: row.durationMs,
    blurhash: row.blurhash,
    waveform: Array.isArray(row.waveform) ? (row.waveform as number[]) : null,
    // View-once media is never exposed here; it is issued only by the burn endpoint.
    url: row.viewOnce || purged ? null : mediaUrl(row.id, 'full'),
    thumbnailUrl:
      !row.viewOnce && !purged && row.thumbnailKey ? mediaUrl(row.id, 'thumb') : null,
    viewOnce: row.viewOnce,
    openedAt: row.openedAt ? row.openedAt.toISOString() : null,
  };
}

/**
 * The collapsed view of a message from a user this viewer blocked. The sender,
 * text, media, quote, reactions and call context are withheld until the viewer
 * taps to reveal the message through `GET /v1/messages/:id/reveal`.
 */
export function maskBlockedMessage(message: MessageDTO): MessageDTO {
  return {
    ...message,
    body: null,
    encrypted: false,
    sender: null,
    replyToId: null,
    replyTo: null,
    reactions: [],
    forwarded: false,
    pinned: false,
    starred: false,
    linkPreviews: [],
    editedAt: null,
    receipts: [],
    attachments: [],
    viewOnce: false,
    viewedAt: null,
    status: null,
    call: null,
    senderBlocked: true,
  };
}

export function toMessage(
  row: MessageRow,
  viewerId: string,
  blockedSenderIds?: ReadonlySet<string>,
): MessageDTO {
  const mine = row.senderId === viewerId;
  const deleted = row.deletedForEveryone;
  const group = row.conversation.type === 'GROUP';
  const hiddenReply =
    Boolean(row.replyTo?.senderId) && group && blockedSenderIds?.has(row.replyTo!.senderId!);
  const message: MessageDTO = {
    id: row.id,
    clientId: row.clientId,
    conversationId: row.conversationId,
    seq: row.seq.toString(),
    type: row.type,
    // A tombstone must not keep leaking text or media metadata.
    body: deleted ? null : row.body,
    encrypted: row.encrypted,
    sender: row.sender ? toUserSummary(row.sender) : null,
    replyToId: row.replyToId,
    replyTo:
      deleted || !row.replyTo
        ? null
        : {
            id: row.replyTo.id,
            seq: row.replyTo.seq.toString(),
            senderId: row.replyTo.senderId,
            senderName: hiddenReply ? 'Blocked user' : (row.replyTo.sender?.displayName ?? null),
            type: row.replyTo.type,
            body: hiddenReply || row.replyTo.deletedForEveryone ? null : row.replyTo.body,
            deleted: row.replyTo.deletedForEveryone,
          },
    reactions: deleted ? [] : groupReactions(row.reactions),
    forwarded: Boolean(row.forwardedFromId) && !deleted,
    pinned: Boolean(row.pinnedAt) && !deleted,
    starred: !deleted && row.stars.some((star) => star.userId === viewerId),
    linkPreviews: deleted
      ? []
      : row.linkPreviews.map((preview) => ({
          id: preview.id,
          url: preview.url,
          title: preview.title,
          description: preview.description,
          siteName: preview.siteName,
          imageUrl: preview.imageKey ? linkPreviewImageUrl(preview.id) : null,
        })),
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt ? row.editedAt.toISOString() : null,
    deletedForEveryone: row.deletedForEveryone,
    receipts: row.receipts.map((receipt) => ({
      userId: receipt.userId,
      state: receipt.state,
    })),
    attachments: deleted ? [] : row.attachments.map(toAttachmentDTO),
    viewOnce: row.viewOnce,
    viewedAt: row.viewedAt ? row.viewedAt.toISOString() : null,
    status: mine ? aggregateStatus(row.receipts, viewerId) : null,
    call: row.call
      ? {
          id: row.call.id,
          kind: row.call.kind as CallKind,
          status: row.call.status as CallStatus,
          endReason: row.call.endReason as CallEndReason | null,
          durationSeconds: row.call.durationSeconds,
        }
      : null,
    senderBlocked: false,
  };

  // A blocked sender's group messages arrive collapsed for the blocker only.
  if (group && !mine && row.senderId && blockedSenderIds?.has(row.senderId)) {
    return maskBlockedMessage(message);
  }
  return message;
}

export function toConversation(
  row: ConversationRow,
  viewerId: string,
  unreadCount: number,
  lastMessage: {
    body: string | null;
    type: MessageDTO['type'];
    senderId: string | null;
    createdAt: Date;
    call?: { kind: string; status: string; durationSeconds: number | null } | null;
  } | null,
  /** Accounts this viewer blocked; hidden from group rosters and previews. */
  blockedIds?: ReadonlySet<string>,
): ConversationDTO {
  const visible =
    row.type === 'GROUP' && blockedIds
      ? row.participants.filter((participant) => !blockedIds.has(participant.userId))
      : row.participants;
  const participants = visible.map((participant) => ({
    ...toUserSummary(participant.user),
    role: participant.role,
    joinedAt: participant.joinedAt.toISOString(),
  }));
  const peer =
    row.type === 'DIRECT'
      ? (participants.find((participant) => participant.id !== viewerId) ?? null)
      : null;
  const mine = row.participants.find((participant) => participant.userId === viewerId);
  const blockedPreview = Boolean(
    row.type === 'GROUP' &&
      lastMessage?.senderId &&
      blockedIds?.has(lastMessage.senderId),
  );
  const avatarUrl = row.avatarAttachmentId
    ? mediaUrl(row.avatarAttachmentId, row.avatarAttachment?.thumbnailKey ? 'thumb' : 'full')
    : row.avatarUrl;

  return {
    id: row.id,
    type: row.type,
    title: row.title,
    description: row.description,
    avatarUrl,
    lastMessageAt: row.lastMessageAt ? row.lastMessageAt.toISOString() : null,
    unreadCount,
    myRole: mine?.role ?? 'MEMBER',
    mutedUntil: mine?.mutedUntil ? mine.mutedUntil.toISOString() : null,
    pinned: mine?.isPinned ?? false,
    archived: mine?.isArchived ?? false,
    saved:
      row.type === 'DIRECT' &&
      row.participants.length === 1 &&
      row.participants[0]?.userId === viewerId,
    participants,
    peer,
    lastMessage: lastMessage
      ? {
          body: blockedPreview ? null : lastMessage.body,
          type: lastMessage.type,
          senderId: lastMessage.senderId,
          createdAt: lastMessage.createdAt.toISOString(),
          call:
            !blockedPreview && lastMessage.call
              ? {
                  kind: lastMessage.call.kind as CallKind,
                  status: lastMessage.call.status as CallStatus,
                  durationSeconds: lastMessage.call.durationSeconds,
                }
              : null,
          ...(blockedPreview ? { blockedSender: true } : {}),
        }
      : null,
  };
}
