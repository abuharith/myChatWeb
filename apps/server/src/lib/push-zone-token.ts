import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env';

/**
 * A token the service worker sends back with a zone report. It is derived from
 * the server secret and the subscription id, so nothing extra is stored and a
 * token for one device cannot name another. The derivation string keeps this
 * token apart from the access and refresh tokens.
 */
const KEY = createHmac('sha256', env.JWT_ACCESS_SECRET)
  .update('voidlink-push-zone-report')
  .digest();

export function zoneToken(subscriptionId: string): string {
  return createHmac('sha256', KEY).update(subscriptionId).digest('base64url');
}

export function zoneTokenMatches(subscriptionId: string, token: string): boolean {
  const expected = Buffer.from(zoneToken(subscriptionId));
  const given = Buffer.from(token);
  if (given.length !== expected.length) return false;
  return timingSafeEqual(given, expected);
}
