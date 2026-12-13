import { prisma } from '../lib/prisma';
import { inQuietHours } from '../lib/quiet-hours';

export interface SubscriptionKeys {
  p256dh: string;
  auth: string;
}

/**
 * One row per endpoint. A browser profile that signs in as another account
 * re-points its subscription to that account instead of leaving the previous
 * user's notifications going to it.
 */
export async function saveSubscription(
  userId: string,
  endpoint: string,
  keys: SubscriptionKeys,
  userAgent: string | null,
) {
  const now = new Date();
  return prisma.pushSubscription.upsert({
    where: { endpoint },
    create: { userId, endpoint, p256dh: keys.p256dh, auth: keys.auth, userAgent },
    update: {
      userId,
      p256dh: keys.p256dh,
      auth: keys.auth,
      userAgent,
      lastUsedAt: now,
      failureCount: 0,
    },
  });
}

export async function listForUser(userId: string) {
  return prisma.pushSubscription.findMany({
    where: { userId },
    orderBy: { createdAt: 'asc' },
  });
}

/** A zone report names the subscription it came from, never an account. */
export async function findOwnerById(id: string) {
  return prisma.pushSubscription.findUnique({
    where: { id },
    select: { userId: true },
  });
}

export async function deleteByEndpoint(userId: string, endpoint: string) {
  const { count } = await prisma.pushSubscription.deleteMany({
    where: { userId, endpoint },
  });
  return count;
}

/** A push service that answers 404/410 has forgotten the subscription. */
export async function deleteByIds(ids: string[]) {
  if (ids.length === 0) return 0;
  const { count } = await prisma.pushSubscription.deleteMany({
    where: { id: { in: ids } },
  });
  return count;
}

/**
 * Why a delivery should not go out, read in one query: the account's own switch
 * first, then its quiet hours. `allowed` means the device may be pushed.
 */
export type DeliveryState = 'allowed' | 'muted' | 'quiet';

export async function deliveryState(userId: string, now: Date): Promise<DeliveryState> {
  const row = await prisma.userSettings.findUnique({
    where: { userId },
    select: {
      pushEnabled: true,
      dndStartsAt: true,
      dndEndsAt: true,
      timeZone: true,
    },
  });
  if (row && !row.pushEnabled) return 'muted';
  // The window is read on the account's own clock, not the server's.
  return inQuietHours(row?.dndStartsAt, row?.dndEndsAt, now, row?.timeZone)
    ? 'quiet'
    : 'allowed';
}

/** The account's own push switch; a missing settings row means the default (on). */
export async function pushEnabled(userId: string): Promise<boolean> {
  const row = await prisma.userSettings.findUnique({
    where: { userId },
    select: { pushEnabled: true },
  });
  return row?.pushEnabled ?? true;
}

export async function markUsed(ids: string[]) {
  if (ids.length === 0) return;
  await prisma.pushSubscription.updateMany({
    where: { id: { in: ids } },
    data: { lastUsedAt: new Date() },
  });
}

export async function markFailure(ids: string[]) {
  if (ids.length === 0) return;
  await prisma.pushSubscription.updateMany({
    where: { id: { in: ids } },
    data: { failureCount: { increment: 1 } },
  });
}
