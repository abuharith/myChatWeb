import type { NotificationType, Prisma } from '../generated/prisma/client';
import { prisma } from '../lib/prisma';

export interface NewNotification {
  id: string;
  userId: string;
  type: NotificationType;
  payload: Prisma.InputJsonValue;
}

/**
 * `skipDuplicates` plus caller-chosen ids make recording idempotent: the ring
 * sweep and a concurrent close can both try to record the same miss without
 * inflating the badge.
 */
export async function createMany(rows: NewNotification[]) {
  if (rows.length === 0) return;
  await prisma.notification.createMany({ data: rows, skipDuplicates: true });
}

export async function findByIds(ids: string[]) {
  if (ids.length === 0) return [];
  return prisma.notification.findMany({ where: { id: { in: ids } } });
}

export async function listUnread(
  userId: string,
  types: readonly NotificationType[],
  limit: number,
) {
  return prisma.notification.findMany({
    where: { userId, readAt: null, type: { in: [...types] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit,
  });
}

export async function unreadCount(userId: string, types: readonly NotificationType[]) {
  return prisma.notification.count({
    where: { userId, readAt: null, type: { in: [...types] } },
  });
}

export async function markRead(
  userId: string,
  types: readonly NotificationType[],
  now: Date = new Date(),
) {
  return prisma.notification.updateMany({
    where: { userId, readAt: null, type: { in: [...types] } },
    data: { readAt: now },
  });
}
