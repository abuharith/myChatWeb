import type { PushSubscription } from '@prisma/client';
// web-push is CommonJS; a namespace import is what Node can load at runtime.
import * as webpush from 'web-push';
import type {
  PushPayload,
  PushSubscribeInput,
  PushSubscriptionDTO,
  PushTestResultDTO,
  PushZonePatchInput,
  PushZoneReportInput,
} from '@voidlink/shared';
import { env } from '../config/env';
import { forbidden, notFound } from '../lib/errors';
import { logger } from '../lib/logger';
import { zoneToken, zoneTokenMatches } from '../lib/push-zone-token';
import * as repo from '../repositories/push.repo';
import * as settingsRepo from '../repositories/settings.repo';

/** Seconds the push service gets before the send is abandoned. */
const SEND_TIMEOUT_MS = 10_000;

const vapid =
  env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
    ? {
        publicKey: env.VAPID_PUBLIC_KEY,
        privateKey: env.VAPID_PRIVATE_KEY,
        subject: env.VAPID_SUBJECT,
      }
    : null;

if (vapid) {
  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
}

export function isEnabled(): boolean {
  return vapid !== null;
}

/** The application server key the browser passes to `pushManager.subscribe`. */
export function publicKey(): string | null {
  return vapid?.publicKey ?? null;
}

function toDTO(row: PushSubscription): PushSubscriptionDTO {
  return {
    id: row.id,
    endpoint: row.endpoint,
    userAgent: row.userAgent,
    timeZone: row.timeZone,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt.toISOString(),
    failureCount: row.failureCount,
  };
}

export async function subscribe(
  userId: string,
  input: PushSubscribeInput,
): Promise<PushSubscriptionDTO> {
  return toDTO(
    await repo.saveSubscription(
      userId,
      input.endpoint,
      input.keys,
      input.userAgent ?? null,
    ),
  );
}

export async function list(userId: string): Promise<PushSubscriptionDTO[]> {
  return (await repo.listForUser(userId)).map(toDTO);
}

export async function unsubscribe(userId: string, endpoint: string): Promise<boolean> {
  return (await repo.deleteByEndpoint(userId, endpoint)) > 0;
}

/**
 * Sends one payload to every subscription the account still holds. A push
 * service that answers 404/410 has dropped the subscription, so the row goes
 * with it; any other failure only raises the counter, because a temporary
 * outage must not lose the device for good.
 */
export async function sendToSubscriptions(
  subscriptions: Awaited<ReturnType<typeof repo.listForUser>>,
  payload: PushPayload,
): Promise<PushTestResultDTO> {
  if (!vapid) return { enabled: false, sent: 0, failed: 0, removed: 0 };
  if (subscriptions.length === 0) return { enabled: true, sent: 0, failed: 0, removed: 0 };

  // Each subscription carries its own report token, so a worker that wakes
  // with the app closed can send the device zone back for that one device.
  const results = await Promise.allSettled(
    subscriptions.map((row) =>
      webpush.sendNotification(
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        JSON.stringify({
          ...payload,
          report: { subscriptionId: row.id, token: zoneToken(row.id) },
        }),
        { timeout: SEND_TIMEOUT_MS },
      ),
    ),
  );

  const delivered: string[] = [];
  const stale: string[] = [];
  const failed: string[] = [];
  results.forEach((result, index) => {
    const row = subscriptions[index];
    if (!row) return;
    if (result.status === 'fulfilled') {
      delivered.push(row.id);
      return;
    }
    const statusCode = (result.reason as { statusCode?: number } | undefined)?.statusCode;
    if (statusCode === 404 || statusCode === 410) {
      stale.push(row.id);
    } else {
      failed.push(row.id);
      logger.warn('push send failed', {
        subscriptionId: row.id,
        statusCode: statusCode ?? null,
        error:
          result.reason instanceof Error ? result.reason.message : String(result.reason),
      });
    }
  });

  await Promise.all([
    repo.markUsed(delivered),
    repo.markFailure(failed),
    repo.deleteByIds(stale),
  ]);

  return {
    enabled: true,
    sent: delivered.length,
    failed: failed.length,
    removed: stale.length,
  };
}

/**
 * A zone report from a service worker that a push woke while the app was
 * closed. The token names one subscription, so no login travels in the payload.
 * The zone lands on that one device, so another device's window cannot move.
 * Only a saved quiet-hours window is worth tracking, and the two times stay as
 * set on the account.
 */
export async function reportTimeZone(input: PushZoneReportInput): Promise<boolean> {
  if (!zoneTokenMatches(input.subscriptionId, input.token)) {
    throw forbidden('That zone report is not signed for this device');
  }
  const subscription = await repo.findOwnerById(input.subscriptionId);
  if (!subscription) throw notFound('That device is no longer subscribed');

  const window = await settingsRepo.quietWindow(subscription.userId);
  if (!window?.dndStartsAt || !window.dndEndsAt) return false;
  if (subscription.timeZone === input.timeZone) return false;

  await repo.setSubscriptionZone(subscription.id, input.timeZone);
  return true;
}

/**
 * The same move from an open app. The endpoint is scoped by the signed-in
 * account, so one account cannot move another account's device.
 */
export async function setDeviceTimeZone(
  userId: string,
  input: PushZonePatchInput,
): Promise<boolean> {
  const subscription = await repo.findByEndpoint(userId, input.endpoint);
  if (!subscription) throw notFound('That device is not subscribed');
  if (subscription.timeZone === input.timeZone) return false;

  await repo.setSubscriptionZone(subscription.id, input.timeZone);
  return true;
}

/**
 * Push for one account, used by the test button now and by message delivery
 * later. The account's own switch is the final word: a user who turned push off
 * in settings gets nothing even while their old subscriptions still exist.
 */
export async function sendToUser(
  userId: string,
  payload: PushPayload,
  options: { ignoreSettings?: boolean } = {},
): Promise<PushTestResultDTO> {
  if (!vapid) return { enabled: false, sent: 0, failed: 0, removed: 0 };

  if (!options.ignoreSettings) {
    if (!(await repo.pushEnabled(userId))) {
      return { enabled: true, sent: 0, failed: 0, removed: 0 };
    }
  }

  return sendToSubscriptions(await repo.listForUser(userId), payload);
}
