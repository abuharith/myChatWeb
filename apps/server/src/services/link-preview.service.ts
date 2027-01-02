import { randomUUID } from 'node:crypto';
import { linksToPreview, type MessageDTO } from '@voidlink/shared';
import { linkPreviewsEnabled } from '../config/env';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors';
import {
  fetchLinkPreview,
  LinkPreviewError,
  type FetchedLinkPreview,
} from '../lib/link-preview';
import { logger } from '../lib/logger';
import { verifyLinkPreviewToken } from '../lib/media-signing';
import { prisma } from '../lib/prisma';
import { emitMessageUpdate } from '../lib/realtime';
import { putObject } from '../lib/storage';
import { findMessage } from '../repositories/messages.repo';
import { toMessage } from './dto';

/**
 * Safe link previews (WP-F F4): fetches titles, descriptions, site names and a
 * copied image through the SSRF-safe fetcher, caches results by URL, and lets
 * the sender remove the preview from their message.
 */

/** A successful fetch is reused for a week; a failed one is retried after an hour. */
export const PREVIEW_CACHE_OK_MS = 7 * 24 * 60 * 60 * 1000;
export const PREVIEW_CACHE_FAIL_MS = 60 * 60 * 1000;

export interface LinkPreviewDeps {
  fetchPreview?: (url: string) => Promise<FetchedLinkPreview>;
  saveImage?: (key: string, bytes: Buffer, contentType: string) => Promise<void>;
}

export interface RefreshResult {
  created: number;
}

interface CacheRow {
  url: string;
  title: string | null;
  description: string | null;
  siteName: string | null;
  imageKey: string | null;
  imageMime: string | null;
  fetchedAt: Date;
  failedAt: Date | null;
}

function isFreshSuccess(cache: CacheRow, now: number): boolean {
  return cache.failedAt === null && now - cache.fetchedAt.getTime() < PREVIEW_CACHE_OK_MS;
}

function isFreshFailure(cache: CacheRow, now: number): boolean {
  return cache.failedAt !== null && now - cache.failedAt.getTime() < PREVIEW_CACHE_FAIL_MS;
}

function previewRowsFromCache(messageId: string, cache: CacheRow) {
  return {
    messageId,
    url: cache.url,
    title: cache.title,
    description: cache.description,
    siteName: cache.siteName,
    imageKey: cache.imageKey,
    imageMime: cache.imageMime,
  };
}

/**
 * Fetches and stores previews for one message. Only plain TEXT messages get
 * previews. A message that already has preview rows (or rows the sender
 * removed) is left alone, so an edited message must delete its old rows first.
 */
export async function refreshLinkPreviews(
  messageId: string,
  deps: LinkPreviewDeps = {},
): Promise<RefreshResult> {
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      senderId: true,
      type: true,
      body: true,
      encrypted: true,
      viewOnce: true,
      deletedForEveryone: true,
      deletedAt: true,
      conversation: { select: { type: true } },
    },
  });
  if (
    !message ||
    message.type !== 'TEXT' ||
    message.encrypted ||
    message.viewOnce ||
    message.deletedForEveryone ||
    message.deletedAt ||
    !message.body
  ) {
    return { created: 0 };
  }

  const existing = await prisma.linkPreview.findFirst({
    where: { messageId },
    select: { id: true },
  });
  if (existing) return { created: 0 };

  const urls = linksToPreview(message.body);
  if (urls.length === 0) return { created: 0 };

  const fetchPreview = deps.fetchPreview ?? ((url: string) => fetchLinkPreview(url));
  const saveImage = deps.saveImage ?? putObject;
  const rows: Array<ReturnType<typeof previewRowsFromCache>> = [];

  for (const url of urls) {
    const now = Date.now();
    const cache = await prisma.linkPreviewCache.findUnique({ where: { url } });
    if (cache) {
      if (isFreshSuccess(cache, now)) {
        rows.push(previewRowsFromCache(messageId, cache));
        continue;
      }
      if (isFreshFailure(cache, now)) continue;
    }

    let fetched: FetchedLinkPreview;
    try {
      fetched = await fetchPreview(url);
    } catch (error) {
      const reason = error instanceof LinkPreviewError ? error.code : 'error';
      logger.debug('link preview not fetched', { url, reason });
      await prisma.linkPreviewCache.upsert({
        where: { url },
        create: { url, failedAt: new Date() },
        update: { failedAt: new Date() },
      });
      continue;
    }

    if (!fetched.title && !fetched.description && !fetched.image) continue;

    let imageKey: string | null = null;
    let imageMime: string | null = null;
    if (fetched.image) {
      const key = `link-previews/${randomUUID()}.${fetched.image.extension}`;
      try {
        await saveImage(key, fetched.image.bytes, fetched.image.mimeType);
        imageKey = key;
        imageMime = fetched.image.mimeType;
      } catch (error) {
        logger.warn('link preview image not stored', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const saved = await prisma.linkPreviewCache.upsert({
      where: { url },
      create: {
        url,
        title: fetched.title,
        description: fetched.description,
        siteName: fetched.siteName,
        imageKey,
        imageMime,
        fetchedAt: new Date(),
        failedAt: null,
      },
      update: {
        title: fetched.title,
        description: fetched.description,
        siteName: fetched.siteName,
        imageKey,
        imageMime,
        fetchedAt: new Date(),
        failedAt: null,
      },
    });
    rows.push(previewRowsFromCache(messageId, saved));
  }

  if (rows.length === 0) return { created: 0 };
  await prisma.linkPreview.createMany({ data: rows, skipDuplicates: true });

  // The whole room gets the refreshed message so cards appear without a reload.
  const row = await findMessage(messageId);
  if (row) {
    const updated = toMessage(row, message.senderId ?? '');
    emitMessageUpdate(updated, { group: message.conversation.type === 'GROUP' });
  }
  return { created: rows.length };
}

/**
 * Background fetch after a send, edit or forward. Never throws: a slow or
 * failing site must not delay or fail the message.
 */
export function scheduleLinkPreviews(messageId: string): void {
  if (!linkPreviewsEnabled) return;
  void refreshLinkPreviews(messageId).catch((error) => {
    logger.warn('link preview fetch failed', {
      messageId,
      error: error instanceof Error ? error.message : String(error),
    });
  });
}

/**
 * The sender removes the preview cards of their own message. Rows are kept
 * with `removedAt` set, so the same message never fetches them again.
 */
export async function removeLinkPreview(userId: string, messageId: string): Promise<MessageDTO> {
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    select: {
      id: true,
      senderId: true,
      deletedForEveryone: true,
      deletedAt: true,
      conversation: {
        select: {
          type: true,
          participants: { where: { leftAt: null }, select: { userId: true } },
        },
      },
    },
  });
  if (!message || !message.conversation.participants.some((row) => row.userId === userId)) {
    throw notFound('Message not found');
  }
  if (message.senderId !== userId) {
    throw forbidden('Only the sender can remove a link preview');
  }
  if (message.deletedForEveryone || message.deletedAt) {
    throw badRequest('Deleted messages have no link previews');
  }

  await prisma.linkPreview.updateMany({
    where: { messageId, removedAt: null },
    data: { removedAt: new Date() },
  });

  const row = await findMessage(messageId);
  if (!row) throw notFound('Message not found');
  const updated = toMessage(row, userId);
  emitMessageUpdate(updated, { group: message.conversation.type === 'GROUP' });
  return updated;
}

/** Resolves the stored image for a signed preview image request. */
export async function resolvePreviewImage(
  previewId: string,
  token: string | undefined,
): Promise<{ key: string; mimeType: string }> {
  if (!verifyLinkPreviewToken(previewId, token)) {
    throw new AppError(401, 'PREVIEW_TOKEN_INVALID', 'This image link has expired');
  }
  const preview = await prisma.linkPreview.findUnique({
    where: { id: previewId },
    select: {
      imageKey: true,
      imageMime: true,
      removedAt: true,
      message: { select: { deletedForEveryone: true, deletedAt: true } },
    },
  });
  if (
    !preview ||
    !preview.imageKey ||
    !preview.imageMime ||
    preview.removedAt ||
    preview.message?.deletedForEveryone ||
    preview.message?.deletedAt
  ) {
    throw notFound('Image not found');
  }
  return { key: preview.imageKey, mimeType: preview.imageMime };
}
