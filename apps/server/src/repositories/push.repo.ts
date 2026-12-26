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
    select: { id: true, userId: true, timeZone: true },
  });
}

/** The open-app zone move names the device by endpoint and is scoped by user. */
export async function findByEndpoint(userId: string, endpoint: string) {
  return prisma.pushSubscription.findFirst({
    where: { userId, endpoint },
    select: { id: true, timeZone: true },
  });
}

/** Only one device's zone moves; its window still comes from the account. */
export async function setSubscriptionZone(id: string, timeZone: string) {
  await prisma.pushSubscription.update({ where: { id }, data: { timeZone } });
}

export async function deleteByEndpoint(userId: string, endpoint: string) {
  const { count } = await prisma.pushSubscription.deleteMany({
    where: { userId, endpoint },
  });
  return count;
}

/**
 * A sign-in from another account on the same browser: the endpoint belongs to
 * one account at a time, so the previous owner's row is removed. The new
 * account starts with no device until it turns push on again.
 */
export async function deleteEndpointForOtherUsers(endpoint: string, userId: string) {
  const { count } = await prisma.pushSubscription.deleteMany({
    where: { endpoint, userId: { not: userId } },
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
 * What one delivery may do for an account, decided device by device: the
 * account's own switch first, then each subscription's quiet hours. A device
 * reads the window on its own reported zone, and on the account zone when it
 * has never reported one. `allowed` holds the devices that may be pushed.
 */
export interface DeliveryPlan {
  muted: boolean;
  allowed: Awaited<ReturnType<typeof listForUser>>;
  /** Devices skipped because their own clock is inside the window. */
  quiet: number;
}

export async function deliveryPlan(userId: string, now: Date): Promise<DeliveryPlan> {
  const [settings, subscriptions] = await Promise.all([
    prisma.userSettings.findUnique({
      where: { userId },
      select: {
        pushEnabled: true,
        dndStartsAt: true,
        dndEndsAt: true,
        timeZone: true,
      },
    }),
    listForUser(userId),
  ]);
  if (settings && !settings.pushEnabled) return { muted: true, allowed: [], quiet: 0 };

  const allowed: DeliveryPlan['allowed'] = [];
  let quiet = 0;
  for (const subscription of subscriptions) {
    // The device's own zone wins; the account zone is the fallback for a device
    // that has not reported one.
    const zone = subscription.timeZone ?? settings?.timeZone ?? null;
    if (inQuietHours(settings?.dndStartsAt, settings?.dndEndsAt, now, zone)) {
      quiet += 1;
    } else {
      allowed.push(subscription);
    }
  }
  return { muted: false, allowed, quiet };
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
