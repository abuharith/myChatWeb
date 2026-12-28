import type { PushSubscription } from '../generated/prisma/client';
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

/** How long one push service call may take before it is abandoned. */
const SEND_TIMEOUT_MS = 5_000;
/** Attempts for a subscription after a temporary push service failure. */
const MAX_ATTEMPTS = 3;
/** Delays between attempts. */
const RETRY_DELAYS_MS = [500, 2_000];

export interface SendOptions {
  /** Total attempts for a subscription; 404/410 are never retried. */
  attempts?: number;
  /** Delays between attempts, in milliseconds. */
  retryDelaysMs?: number[];
  /** How long one push service call may take. */
  timeoutMs?: number;
}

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
 * A sign-in on a browser that already holds a push subscription: if the
 * endpoint still belongs to another account, remove that account's row. A
 * failure is logged and never blocks the sign-in; the old row is then replaced
 * when the new account next subscribes the same endpoint.
 */
export async function releaseOtherAccounts(
  endpoint: string | undefined,
  userId: string,
): Promise<number> {
  if (!endpoint) return 0;
  try {
    return await repo.deleteEndpointForOtherUsers(endpoint, userId);
  } catch (error) {
    logger.warn('could not release a push endpoint on sign-in', {
      error: error instanceof Error ? error.message : String(error),
    });
    return 0;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * One push service call with a hard deadline. web-push has its own timeout; this
 * guard also stops a connection that never settles from holding a worker.
 */
function pushOne(
  row: Awaited<ReturnType<typeof repo.listForUser>>[number],
  payload: PushPayload,
  timeoutMs: number,
): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('push send timed out')), timeoutMs + 100);
  });
  // Each subscription carries its own report token, so a worker that wakes
  // with the app closed can send the device zone back for that one device.
  const call = Promise.resolve().then(() =>
    webpush.sendNotification(
      { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
      JSON.stringify({
        ...payload,
        report: { subscriptionId: row.id, token: zoneToken(row.id) },
      }),
      { timeout: timeoutMs },
    ),
  );
  return Promise.race([call, guard]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Sends one payload to every subscription the account still holds. A push
 * service that answers 404/410 has dropped the subscription, so the row goes
 * with it at once. Any other failure is tried again after a short delay, up to
 * a small number of attempts; only when every attempt failed does the row get
 * a higher failure counter, because a temporary outage must not lose the device
 * for good. Each call has its own timeout, so one stalled endpoint cannot hold
 * the others.
 */
export async function sendToSubscriptions(
  subscriptions: Awaited<ReturnType<typeof repo.listForUser>>,
  payload: PushPayload,
  options: SendOptions = {},
): Promise<PushTestResultDTO> {
  if (!vapid) return { enabled: false, sent: 0, failed: 0, removed: 0 };
  if (subscriptions.length === 0) return { enabled: true, sent: 0, failed: 0, removed: 0 };

  const attempts = Math.max(1, options.attempts ?? MAX_ATTEMPTS);
  const retryDelays = options.retryDelaysMs ?? RETRY_DELAYS_MS;
  const timeoutMs = Math.max(1, options.timeoutMs ?? SEND_TIMEOUT_MS);

  const delivered: string[] = [];
  const stale: string[] = [];
  let failed: string[] = [];
  let waiting = [...subscriptions];

  for (let attempt = 1; attempt <= attempts && waiting.length > 0; attempt += 1) {
    if (attempt > 1) {
      await sleep(retryDelays[attempt - 2] ?? retryDelays.at(-1) ?? 0);
    }

    const batch = waiting;
    const results = await Promise.allSettled(
      batch.map((row) => pushOne(row, payload, timeoutMs)),
    );

    const retry: typeof batch = [];
    failed = [];
    results.forEach((result, index) => {
      const row = batch[index];
      if (!row) return;
      if (result.status === 'fulfilled') {
        delivered.push(row.id);
        return;
      }
      const statusCode = (result.reason as { statusCode?: number } | undefined)?.statusCode;
      if (statusCode === 404 || statusCode === 410) {
        stale.push(row.id);
        return;
      }
      failed.push(row.id);
      if (attempt < attempts) {
        retry.push(row);
      } else {
        logger.warn('push send failed', {
          subscriptionId: row.id,
          statusCode: statusCode ?? null,
          attempts: attempt,
          error:
            result.reason instanceof Error ? result.reason.message : String(result.reason),
        });
      }
    });
    waiting = retry;
  }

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
