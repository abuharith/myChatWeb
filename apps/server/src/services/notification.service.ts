import type {
  CallDTO,
  CallKind,
  CallNotificationDTO,
  CallNotificationOutcome,
  NotificationFeedDTO,
} from '@voidlink/shared';
import type { Notification } from '../generated/prisma/client';
import { prisma } from '../lib/prisma';
import { emitCallNotification, emitNotificationRead } from '../lib/realtime';
import * as notificationsRepo from '../repositories/notifications.repo';
import { scheduleMissedCallPush } from './message-push.service';

const CALL_NOTIFICATION_TYPES = ['CALL_MISSED'] as const;
const FEED_LIMIT = 20;

interface CallNotificationPayload {
  callId: string;
  conversationId: string;
  kind: CallKind;
  outcome: CallNotificationOutcome;
  fromUserId: string;
  fromDisplayName: string;
  fromAvatarUrl: string | null;
}

function payloadOf(row: Notification): CallNotificationPayload | null {
  const payload = row.payload as Partial<CallNotificationPayload> | null;
  if (!payload || typeof payload.callId !== 'string') return null;
  if (
    typeof payload.conversationId !== 'string' ||
    typeof payload.fromUserId !== 'string'
  ) {
    return null;
  }
  if (payload.kind !== 'AUDIO' && payload.kind !== 'VIDEO') return null;
  if (payload.outcome !== 'MISSED' && payload.outcome !== 'DECLINED') return null;

  return {
    callId: payload.callId,
    conversationId: payload.conversationId,
    kind: payload.kind,
    outcome: payload.outcome,
    fromUserId: payload.fromUserId,
    fromDisplayName:
      typeof payload.fromDisplayName === 'string' ? payload.fromDisplayName : 'Unknown',
    fromAvatarUrl: typeof payload.fromAvatarUrl === 'string' ? payload.fromAvatarUrl : null,
  };
}

function toCallNotification(row: Notification): CallNotificationDTO | null {
  const payload = payloadOf(row);
  if (!payload) return null;
  return {
    id: row.id,
    callId: payload.callId,
    conversationId: payload.conversationId,
    kind: payload.kind,
    outcome: payload.outcome,
    from: {
      id: payload.fromUserId,
      displayName: payload.fromDisplayName,
      avatarUrl: payload.fromAvatarUrl,
    },
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt ? row.readAt.toISOString() : null,
  };
}

/**
 * Writes the missed-call record for a finished call and pushes it to every
 * affected account's tabs. A ring-out is missed by the callees; a refusal is
 * news for the caller. Deterministic ids keep a repeated close from counting
 * the same miss twice.
 */
export async function recordCallNotifications(
  call: CallDTO,
): Promise<CallNotificationDTO[]> {
  if (call.status !== 'MISSED' && call.status !== 'DECLINED') return [];

  const outcome: CallNotificationOutcome = call.status;
  const initiator = call.participants.find((row) => row.userId === call.initiatorId);
  if (!initiator) return [];

  const recipients =
    outcome === 'DECLINED'
      ? [call.initiatorId]
      : call.participants
          .filter((row) => row.userId !== call.initiatorId && row.state !== 'DECLINED')
          .map((row) => row.userId);
  const from =
    outcome === 'DECLINED'
      ? (call.participants.find((row) => row.state === 'DECLINED') ?? initiator)
      : initiator;

  // A block either way keeps the call notice (and push) away from the blocker.
  const blocks = await prisma.block.findMany({
    where: {
      OR: [
        { blockerId: from.userId, blockedId: { in: recipients } },
        { blockedId: from.userId, blockerId: { in: recipients } },
      ],
    },
    select: { blockerId: true, blockedId: true },
  });
  const blockedIds = new Set(
    blocks.map((row) => (row.blockerId === from.userId ? row.blockedId : row.blockerId)),
  );
  const targets = recipients.filter((userId) => !blockedIds.has(userId));
  if (targets.length === 0) return [];

  const rows = targets.map((userId) => ({
    id: `call.${call.id}.${outcome}.${userId}`,
    userId,
    type: 'CALL_MISSED' as const,
    payload: {
      callId: call.id,
      conversationId: call.conversationId,
      kind: call.kind,
      outcome,
      fromUserId: from.userId,
      fromDisplayName: from.displayName,
      fromAvatarUrl: from.avatarUrl,
    },
  }));

  await notificationsRepo.createMany(rows);
  const stored = await notificationsRepo.findByIds(rows.map((row) => row.id));
  const notifications = stored
    .map(toCallNotification)
    .filter((notification): notification is CallNotificationDTO => notification !== null);

  const userIdById = new Map(rows.map((row) => [row.id, row.userId]));
  for (const notification of notifications) {
    const userId = userIdById.get(notification.id);
    if (userId) emitCallNotification(userId, notification);
  }

  // A ring-out is missed by the callees, so their closed tabs get a push. A
  // refusal only concerns the caller, who was just in the app. The push is
  // queued: a slow push service never holds the call close, and a push problem
  // never fails the call, because the notification row is already stored.
  if (outcome === 'MISSED') {
    scheduleMissedCallPush({
      callId: call.id,
      conversationId: call.conversationId,
      kind: call.kind,
      callerName: from.displayName,
      calleeIds: targets,
    });
  }

  return notifications;
}

/** The signed-in account's unread call notifications, newest first. */
export async function feed(userId: string): Promise<NotificationFeedDTO> {
  const [rows, unreadCount] = await Promise.all([
    notificationsRepo.listUnread(userId, CALL_NOTIFICATION_TYPES, FEED_LIMIT),
    notificationsRepo.unreadCount(userId, CALL_NOTIFICATION_TYPES),
  ]);

  return {
    notifications: rows
      .map(toCallNotification)
      .filter((notification): notification is CallNotificationDTO => notification !== null),
    unreadCount,
  };
}

export async function markAllRead(userId: string): Promise<NotificationFeedDTO> {
  const readAt = new Date();
  await notificationsRepo.markRead(userId, CALL_NOTIFICATION_TYPES, readAt);
  // Other tabs and devices clear their badge from this. The timestamp lets a
  // notification that lands after the write stay unread there, and the count is
  // authoritative: the feed is capped at 20 rows, so a tab holding fewer rows
  // than the badge would otherwise keep a phantom remainder.
  const unreadCount = await notificationsRepo.unreadCount(userId, CALL_NOTIFICATION_TYPES);
  emitNotificationRead(userId, { readAt: readAt.toISOString(), unreadCount });
  return feed(userId);
}
