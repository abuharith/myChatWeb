import { createHmac, timingSafeEqual } from 'node:crypto';
import { DATA_EXPORT_TTL_SECONDS } from '@voidlink/shared';
import { env } from '../config/env';

/**
 * Media lives in a private bucket. Delivery URLs carry a short-lived HMAC so
 * <img>/<video> can load them without an Authorization header, and so the
 * server can keep view-once media out of the DTO entirely until it is opened.
 */
const secret = env.MEDIA_SIGNING_SECRET ?? env.JWT_ACCESS_SECRET;

function signature(attachmentId: string, variant: string, expiresAt: number): string {
  return createHmac('sha256', secret)
    .update(`${attachmentId}:${variant}:${expiresAt}`)
    .digest('base64url');
}

export function mediaUrl(
  attachmentId: string,
  variant: 'full' | 'thumb',
  ttlSeconds = env.MEDIA_URL_TTL_SECONDS,
): string {
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  const token = `${expiresAt}.${signature(attachmentId, variant, expiresAt)}`;
  return `/v1/media/${attachmentId}?variant=${variant}&token=${encodeURIComponent(token)}`;
}

export function verifyMediaToken(
  attachmentId: string,
  variant: string,
  token: string | undefined,
): boolean {
  return verifyToken(attachmentId, variant, token);
}

function verifyToken(id: string, variant: string, token: string | undefined): boolean {
  if (!token) return false;
  const [expiresRaw, provided] = token.split('.');
  const expiresAt = Number(expiresRaw);
  if (!Number.isInteger(expiresAt) || !provided) return false;
  if (expiresAt < Math.floor(Date.now() / 1000)) return false;

  const expected = signature(id, variant, expiresAt);
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Signed, time-limited URL for a copied link preview image (WP-F F4). */
export function linkPreviewImageUrl(
  previewId: string,
  ttlSeconds = env.MEDIA_URL_TTL_SECONDS,
): string {
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  const token = `${expiresAt}.${signature(previewId, 'preview', expiresAt)}`;
  return `/v1/link-previews/${previewId}/image?token=${encodeURIComponent(token)}`;
}

export function verifyLinkPreviewToken(previewId: string, token: string | undefined): boolean {
  return verifyToken(previewId, 'preview', token);
}

/** Signed, one-hour link for one account's data export zip (WP-F F6). */
export function exportDownloadUrl(
  userId: string,
  ttlSeconds: number = DATA_EXPORT_TTL_SECONDS,
): { url: string; expiresAt: string } {
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  const token = `${expiresAt}.${signature(userId, 'export', expiresAt)}`;
  return {
    url: `/v1/exports/${encodeURIComponent(userId)}?token=${encodeURIComponent(token)}`,
    expiresAt: new Date(expiresAt * 1000).toISOString(),
  };
}

export function verifyExportToken(userId: string, token: string | undefined): boolean {
  return verifyToken(userId, 'export', token);
}
