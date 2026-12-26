import { z } from 'zod';
import { timeZoneSchema } from './settings';

/**
 * Web Push. A browser subscription is a per-device address plus the two keys
 * the browser generated for it; the server never sees a message body it did not
 * write itself, so the payload stays small and carries no message text.
 */
/**
 * The address of one browser push subscription. The Push API only ever answers
 * with an https URL; a plain-http endpoint would make the server post
 * subscription keys in clear text.
 */
export const pushEndpointSchema = z
  .string()
  .url()
  .max(1024)
  .refine((value) => value.startsWith('https://'), 'The endpoint must use https');

export const pushSubscribeSchema = z.object({
  endpoint: pushEndpointSchema,
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
  }),
  userAgent: z.string().trim().max(512).optional(),
});

export type PushSubscribeInput = z.infer<typeof pushSubscribeSchema>;

export const pushUnsubscribeSchema = z.object({
  endpoint: pushEndpointSchema,
});

export type PushUnsubscribeInput = z.infer<typeof pushUnsubscribeSchema>;

export interface PushSubscriptionDTO {
  id: string;
  endpoint: string;
  userAgent: string | null;
  /** The zone this device reported; null means the account zone applies. */
  timeZone: string | null;
  createdAt: string;
  lastUsedAt: string;
  failureCount: number;
}

/** What the client needs before it can call `pushManager.subscribe`. */
export interface PushKeyDTO {
  /** False when the server has no VAPID keys, so the client can hide the option. */
  enabled: boolean;
  publicKey: string | null;
}

export interface PushTestResultDTO {
  enabled: boolean;
  sent: number;
  failed: number;
  /** Subscriptions the push service reported gone (404/410) and that were dropped. */
  removed: number;
}

/**
 * The device zone a service worker reports after a push wakes it. The token is
 * signed by the server for that one subscription, so the route needs no login.
 */
export const pushZoneReportSchema = z.object({
  subscriptionId: z.string().min(1).max(64),
  token: z.string().min(1).max(128),
  timeZone: timeZoneSchema,
});

export type PushZoneReportInput = z.infer<typeof pushZoneReportSchema>;

/**
 * The same zone move from an open app, which has a session and names its own
 * subscription by endpoint. It touches that one device only.
 */
export const pushZonePatchSchema = z.object({
  endpoint: z.string().url().max(1024),
  timeZone: timeZoneSchema,
});

export type PushZonePatchInput = z.infer<typeof pushZonePatchSchema>;

/** The notification a service worker shows. */
export interface PushPayload {
  title: string;
  body: string;
  /** Tab to open when the notification is clicked; relative to the app origin. */
  url?: string;
  /** Replaces an earlier notification with the same tag instead of stacking. */
  tag?: string;
  /**
   * Lets the worker tell the server the device zone while the app is closed.
   * It travels in the encrypted payload and is never shown.
   */
  report?: { subscriptionId: string; token: string };
}
