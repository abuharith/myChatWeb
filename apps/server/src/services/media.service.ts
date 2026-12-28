import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { encode as encodeBlurhash } from 'blurhash';
import {
  completeUploadSchema,
  presignUploadSchema,
  type AttachmentKind,
  type AttachmentUrlsDTO,
  type CompletedUploadDTO,
  type ConversationMediaItemDTO,
  type ConversationMediaPage,
  type GalleryMediaItemDTO,
  type GalleryMediaPage,
  type OpenViewOnceDTO,
  type PresignedUploadDTO,
} from '@voidlink/shared';
import { env, MIN_VIEW_ONCE_GRACE_SECONDS } from '../config/env';
import { AppError, badRequest, forbidden, notFound } from '../lib/errors';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import type { Prisma } from '../generated/prisma/client';
import { verifyMediaToken, mediaUrl } from '../lib/media-signing';
import { matchesDeclaredMime } from '../lib/file-type';
import {
  downloadObject,
  getObject,
  getObjectBytes,
  headObject,
  mediaBucket,
  presignPut,
  putObject,
} from '../lib/storage';
import { toAttachmentDTO } from './dto';
import { blockedIdsFor } from '../repositories/users.repo';

const run = promisify(execFile);

const VIEW_ONCE_URL_TTL_SECONDS = 300;

/**
 * A view-once link must never outlive the object the sweep is allowed to delete,
 * so it is capped by the configured grace window. Without a grace window the
 * burn still needs a short usable URL for the client to stream it.
 */
export function viewOnceUrlTtlSeconds(
  graceSeconds: number = env.MEDIA_VIEW_ONCE_GRACE_SECONDS,
): number {
  if (graceSeconds <= 0) return MIN_VIEW_ONCE_GRACE_SECONDS;
  return Math.min(VIEW_ONCE_URL_TTL_SECONDS, graceSeconds);
}

/**
 * Once a message is tombstoned, or the sweep has removed its objects, its media
 * must stop being served immediately.
 */
function assertMediaAvailable(attachment: {
  purgedAt: Date | null;
  message?: { deletedForEveryone: boolean; deletedAt: Date | null } | null;
}): void {
  const messageGone = Boolean(
    attachment.message &&
      (attachment.message.deletedForEveryone || attachment.message.deletedAt),
  );
  if (attachment.purgedAt || messageGone) throw notFound('This media has been deleted');
}

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);
const VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/wav',
  'audio/aac',
]);
const FILE_MIMES = new Set(['application/pdf', 'text/plain', 'application/zip']);

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/webm': 'weba',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/wav': 'wav',
  'audio/aac': 'aac',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'application/zip': 'zip',
};

/**
 * Browsers report codec parameters (`audio/webm;codecs=opus`); the stored type
 * and the allow-list hold only the base type.
 */
function baseMimeType(mimeType: string): string {
  return (mimeType.split(';')[0] ?? '').trim().toLowerCase();
}

/** Old or browser-specific names that mean the same allow-listed type. */
const MIME_ALIASES: Record<string, string> = {
  'audio/x-m4a': 'audio/mp4',
};

function canonicalMimeType(mimeType: string): string {
  const base = baseMimeType(mimeType);
  return MIME_ALIASES[base] ?? base;
}

/** The per-kind size cap is enforced by `presignUploadSchema`; only MIME fit remains here. */
function assertMimeAllowed(kind: AttachmentKind, mimeType: string): void {
  const allowedMimes =
    kind === 'IMAGE'
      ? IMAGE_MIMES
      : kind === 'VIDEO'
        ? VIDEO_MIMES
        : kind === 'AUDIO' || kind === 'VOICE'
          ? AUDIO_MIMES
          : FILE_MIMES;

  if (!allowedMimes.has(mimeType)) {
    throw badRequest(`Unsupported ${kind.toLowerCase()} type: ${mimeType}`);
  }
}

async function blurhashOf(buffer: Buffer): Promise<string | null> {
  try {
    const { data, info } = await sharp(buffer)
      .resize(32, 32, { fit: 'inside' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return encodeBlurhash(new Uint8ClampedArray(data), info.width, info.height, 4, 4);
  } catch (error) {
    logger.warn('blurhash failed', { error: String(error) });
    return null;
  }
}

let ffmpegChecked: boolean | null = null;
async function hasFfmpeg(): Promise<boolean> {
  if (ffmpegChecked !== null) return ffmpegChecked;
  try {
    await run(env.FFMPEG_PATH, ['-version'], { timeout: 5000 });
    await run(env.FFPROBE_PATH, ['-version'], { timeout: 5000 });
    ffmpegChecked = true;
  } catch {
    ffmpegChecked = false;
    logger.warn('ffmpeg/ffprobe unavailable; video thumbnails and audio durations are skipped', {
      ffmpeg: env.FFMPEG_PATH,
    });
  }
  return ffmpegChecked;
}

interface Processed {
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  thumbnailKey: string | null;
  blurhash: string | null;
  waveform: number[] | null;
}

/** Reads the first few KiB of an uploaded object for content sniffing. */
async function readPrefix(storageKey: string, maxBytes = 4096): Promise<Buffer> {
  const object = await getObject(storageKey, `bytes=0-${maxBytes - 1}`);
  const body = object.Body as AsyncIterable<Uint8Array> | undefined;
  if (!body) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of body) {
    const buffer = Buffer.from(chunk);
    chunks.push(buffer);
    length += buffer.length;
    if (length >= maxBytes) break;
  }
  return Buffer.concat(chunks).subarray(0, maxBytes);
}

async function processImage(storageKey: string, mimeType: string): Promise<Processed> {
  const original = await getObjectBytes(storageKey);

  if (mimeType === 'image/gif') {
    const meta = await sharp(original, { animated: true, failOn: 'none' }).metadata();
    const thumb = await sharp(original, { animated: false, failOn: 'none' })
      .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 78 })
      .toBuffer();
    const thumbnailKey = `thumbnails/${storageKey}.jpg`;
    await putObject(thumbnailKey, thumb, 'image/jpeg');
    return {
      mimeType,
      sizeBytes: original.length,
      width: meta.width ?? null,
      height: meta.height ?? null,
      durationMs: null,
      thumbnailKey,
      blurhash: await blurhashOf(thumb),
      waveform: null,
    };
  }

  const resized = sharp(original, { failOn: 'none' })
    .rotate()
    .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true });

  // Re-encoding drops EXIF (including GPS) and other container metadata; sharp
  // only preserves it when withMetadata() is called explicitly.
  const output = await (mimeType === 'image/png'
    ? resized.png({ compressionLevel: 9 })
    : mimeType === 'image/webp'
      ? resized.webp({ quality: 82 })
      : mimeType === 'image/avif'
        ? resized.avif({ quality: 50 })
        : resized.jpeg({ quality: 82, mozjpeg: true })).toBuffer();

  const info = await sharp(output).metadata();
  await putObject(storageKey, output, mimeType);

  const thumb = await sharp(output)
    .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 78 })
    .toBuffer();
  const thumbnailKey = `thumbnails/${storageKey}.jpg`;
  await putObject(thumbnailKey, thumb, 'image/jpeg');

  return {
    mimeType,
    sizeBytes: output.length,
    width: info.width ?? null,
    height: info.height ?? null,
    durationMs: null,
    thumbnailKey,
    blurhash: await blurhashOf(output),
    waveform: null,
  };
}

async function processVideo(storageKey: string): Promise<Processed> {
  const directory = await mkdtemp(path.join(tmpdir(), 'voidlink-video-'));
  const input = path.join(directory, 'input');
  try {
    await downloadObject(storageKey, input);
    let durationMs: number | null = null;
    let width: number | null = null;
    let height: number | null = null;
    let thumbnailKey: string | null = null;
    let blurhash: string | null = null;

    if (await hasFfmpeg()) {
      try {
        const probe = await run(
          env.FFPROBE_PATH,
          [
            '-v',
            'error',
            '-select_streams',
            'v:0',
            '-show_entries',
            'stream=width,height:format=duration',
            '-of',
            'json',
            input,
          ],
          { timeout: 30_000 },
        );
        const parsed = JSON.parse(probe.stdout) as {
          streams?: Array<{ width?: number; height?: number }>;
          format?: { duration?: string };
        };
        width = parsed.streams?.[0]?.width ?? null;
        height = parsed.streams?.[0]?.height ?? null;
        const seconds = Number(parsed.format?.duration);
        durationMs = Number.isFinite(seconds) ? Math.round(seconds * 1000) : null;
      } catch (error) {
        logger.warn('ffprobe failed', { error: String(error) });
      }

      const frame = path.join(directory, 'frame.jpg');
      const seek = durationMs ? Math.min(1, durationMs / 2000) : 0;
      try {
        await run(
          env.FFMPEG_PATH,
          ['-ss', String(seek), '-i', input, '-frames:v', '1', '-vf', 'scale=1280:-2', '-y', frame],
          { timeout: 30_000 },
        );
        const thumb = await sharp(frame)
          .resize({ width: 720, height: 720, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 78 })
          .toBuffer();
        thumbnailKey = `thumbnails/${storageKey}.jpg`;
        await putObject(thumbnailKey, thumb, 'image/jpeg');
        blurhash = await blurhashOf(thumb);
      } catch (error) {
        logger.warn('video thumbnail failed', { error: String(error) });
      }
    }

    return {
      mimeType: '',
      sizeBytes: 0,
      width,
      height,
      durationMs,
      thumbnailKey,
      blurhash,
      waveform: null,
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function processAudio(
  storageKey: string,
  durationMs: number | undefined,
  waveform: number[] | undefined,
): Promise<Processed> {
  let resolvedDuration = durationMs ?? null;

  if (resolvedDuration === null && (await hasFfmpeg())) {
    const directory = await mkdtemp(path.join(tmpdir(), 'voidlink-audio-'));
    const input = path.join(directory, 'input');
    try {
      await downloadObject(storageKey, input);
      const probe = await run(
        env.FFPROBE_PATH,
        ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', input],
        { timeout: 20_000 },
      );
      const parsed = JSON.parse(probe.stdout) as { format?: { duration?: string } };
      const seconds = Number(parsed.format?.duration);
      resolvedDuration = Number.isFinite(seconds) ? Math.round(seconds * 1000) : null;
    } catch (error) {
      logger.warn('audio probe failed', { error: String(error) });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  return {
    mimeType: '',
    sizeBytes: 0,
    width: null,
    height: null,
    durationMs: resolvedDuration,
    thumbnailKey: null,
    blurhash: null,
    waveform: waveform ?? null,
  };
}

export async function presignUpload(userId: string, raw: unknown): Promise<PresignedUploadDTO> {
  const input = presignUploadSchema.parse(raw);
  const mimeType = canonicalMimeType(input.mimeType);
  assertMimeAllowed(input.kind, mimeType);

  const id = randomUUID();
  const extension = EXTENSIONS[mimeType] ?? 'bin';
  const storageKey = `uploads/${userId}/${id}.${extension}`;

  await prisma.upload.create({
    data: {
      id,
      userId,
      kind: input.kind,
      storageKey,
      bucket: mediaBucket,
      mimeType,
      sizeBytes: BigInt(input.sizeBytes),
      status: 'PENDING',
      scanStatus: 'PENDING',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });

  const url = await presignPut(storageKey, mimeType);
  return {
    uploadId: id,
    key: storageKey,
    url,
    expiresIn: env.UPLOAD_URL_TTL_SECONDS,
    headers: { 'content-type': mimeType },
  };
}

export async function completeUpload(
  userId: string,
  uploadId: string,
  raw: unknown,
): Promise<CompletedUploadDTO> {
  const meta = completeUploadSchema.parse(raw ?? {});
  const upload = await prisma.upload.findUnique({
    where: { id: uploadId },
    include: { attachment: true },
  });

  if (!upload || upload.userId !== userId) throw notFound('Upload not found');
  if (upload.status === 'READY' && upload.attachment) {
    return { uploadId: upload.id, attachment: toAttachmentDTO(upload.attachment) };
  }
  if (upload.status !== 'PENDING') throw badRequest('This upload can no longer be completed');

  const head = await headObject(upload.storageKey).catch(() => null);
  if (!head) throw badRequest('Upload the file before completing it');
  const actualSize = head.ContentLength ?? 0;
  if (actualSize <= 0) throw badRequest('The uploaded file is empty');
  if (actualSize > Number(upload.sizeBytes) * 1.05 + 1024) {
    throw badRequest('The uploaded file is larger than declared');
  }

  // The declared MIME type is chosen by the client. Check the real bytes before
  // any image/video/audio processing, so an HTML or SVG page cannot be stored as
  // a photo and no file name is ever trusted.
  const prefix = await readPrefix(upload.storageKey);
  if (!matchesDeclaredMime(prefix, upload.mimeType)) {
    throw badRequest('The file content does not match its type');
  }

  let processed: Processed;
  try {
    processed =
      upload.kind === 'IMAGE'
        ? await processImage(upload.storageKey, upload.mimeType)
        : upload.kind === 'VIDEO'
          ? await processVideo(upload.storageKey)
          : upload.kind === 'AUDIO' || upload.kind === 'VOICE'
            ? await processAudio(upload.storageKey, meta.durationMs, meta.waveform)
            : {
                mimeType: '',
                sizeBytes: 0,
                width: null,
                height: null,
                durationMs: null,
                thumbnailKey: null,
                blurhash: null,
                waveform: null,
              };
  } catch (error) {
    if (error instanceof AppError) throw error;
    logger.warn('upload processing rejected a file', {
      uploadId: upload.id,
      error: error instanceof Error ? error.message : String(error),
    });
    throw badRequest('The uploaded file could not be read');
  }

  const attachment = await prisma.$transaction(async (tx) => {
    const created = await tx.attachment.create({
      data: {
        uploadId: upload.id,
        kind: upload.kind,
        storageKey: upload.storageKey,
        bucket: upload.bucket,
        mimeType: upload.mimeType,
        sizeBytes: BigInt(processed.sizeBytes || actualSize),
        width: processed.width,
        height: processed.height,
        durationMs: processed.durationMs,
        thumbnailKey: processed.thumbnailKey,
        blurhash: processed.blurhash,
        waveform: processed.waveform ?? undefined,
        checksum: null,
        scanStatus: 'CLEAN',
      },
    });

    await tx.upload.update({
      where: { id: upload.id },
      data: { status: 'READY', scanStatus: 'CLEAN', completedAt: new Date() },
    });

    return created;
  });

  return { uploadId: upload.id, attachment: toAttachmentDTO(attachment) };
}

export async function openViewOnce(userId: string, attachmentId: string): Promise<OpenViewOnceDTO> {
  const attachment = await prisma.attachment.findUnique({
    where: { id: attachmentId },
    include: {
      message: {
        include: {
          conversation: {
            include: { participants: { where: { leftAt: null }, select: { userId: true } } },
          },
        },
      },
    },
  });

  if (!attachment) throw notFound('Attachment not found');
  assertMediaAvailable(attachment);
  if (!attachment.viewOnce) throw badRequest('This attachment is not view-once');
  if (attachment.kind !== 'IMAGE' && attachment.kind !== 'VIDEO') {
    throw badRequest('Only photos and videos can be view-once');
  }
  const participants = attachment.message?.conversation.participants ?? [];
  if (!participants.some((participant) => participant.userId === userId)) {
    throw forbidden('You are not part of this conversation');
  }

  // Atomic burn: only the first open wins, so two tabs cannot both see it.
  const burned = await prisma.attachment.updateMany({
    where: { id: attachmentId, openedAt: null },
    data: { openedAt: new Date() },
  });
  if (burned.count === 0) {
    throw new AppError(410, 'ATTACHMENT_VIEWED', 'This view-once attachment was already opened');
  }

  if (attachment.messageId) {
    await prisma.message
      .update({ where: { id: attachment.messageId }, data: { viewedAt: new Date() } })
      .catch(() => {});
  }

  const ttlSeconds = viewOnceUrlTtlSeconds();
  return {
    url: mediaUrl(attachment.id, 'full', ttlSeconds),
    expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
  };
}

/**
 * Re-signs delivery URLs for a message attachment. Signed URLs are deliberately
 * short-lived, so a chat left open for longer than the TTL asks for a fresh one
 * instead of rendering a broken image. Access is participant-scoped.
 */
export async function refreshAttachmentUrls(
  userId: string,
  attachmentId: string,
): Promise<AttachmentUrlsDTO> {
  const attachment = await prisma.attachment.findUnique({
    where: { id: attachmentId },
    include: {
      upload: { select: { userId: true } },
      message: {
        include: {
          conversation: {
            include: { participants: { where: { leftAt: null }, select: { userId: true } } },
          },
        },
      },
    },
  });

  if (!attachment) throw notFound('Attachment not found');
  assertMediaAvailable(attachment);
  if (attachment.viewOnce) {
    throw badRequest('Open view-once media through its burn endpoint');
  }

  const allowed = attachment.message
    ? attachment.message.conversation.participants.some(
        (participant) => participant.userId === userId,
      )
    : attachment.upload?.userId === userId;
  if (!allowed) throw forbidden('You do not have access to this media');

  const ttlSeconds = env.MEDIA_URL_TTL_SECONDS;
  return {
    url: mediaUrl(attachment.id, 'full', ttlSeconds),
    thumbnailUrl: attachment.thumbnailKey
      ? mediaUrl(attachment.id, 'thumb', ttlSeconds)
      : null,
    expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
  };
}

const CONVERSATION_MEDIA_DEFAULT: AttachmentKind[] = ['IMAGE', 'VIDEO', 'VOICE', 'FILE'];
const CONVERSATION_MEDIA_BY_FILTER: Record<string, AttachmentKind[]> = {
  image: ['IMAGE'],
  video: ['VIDEO'],
  voice: ['VOICE'],
  file: ['FILE'],
};
const CONVERSATION_MEDIA_LIMIT = 60;
const GALLERY_SEARCH_MAX = 100;

type MediaCursor = { createdAt: Date; id: string };

/** Opaque cursor: the message time and attachment id of the last item served. */
function encodeMediaCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`, 'utf8').toString('base64url');
}

function decodeMediaCursor(value: unknown): MediaCursor | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 256) return null;
  try {
    const text = Buffer.from(value, 'base64url').toString('utf8');
    const separator = text.indexOf('|');
    if (separator <= 0 || separator === text.length - 1) return null;
    const createdAt = new Date(text.slice(0, separator));
    const id = text.slice(separator + 1);
    if (Number.isNaN(createdAt.getTime()) || id.length > 128) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

/** Trimmed gallery search text, or null when the caller left it blank. */
function parseGallerySearch(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== 'string') throw badRequest('Invalid media search');
  const text = value.trim();
  if (text.length === 0) return null;
  if (text.length > GALLERY_SEARCH_MAX) throw badRequest('Invalid media search');
  return text;
}

function parseMediaLimit(value: unknown): number {
  if (value === undefined) return CONVERSATION_MEDIA_LIMIT;
  const limit = typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isInteger(limit) || limit < 1 || limit > CONVERSATION_MEDIA_LIMIT) {
    throw badRequest('Invalid media limit');
  }
  return limit;
}

function parseMediaQuery(query: { kind?: unknown; cursor?: unknown; limit?: unknown }): {
  kinds: AttachmentKind[];
  limit: number;
  cursor: MediaCursor | null;
} {
  let kinds = CONVERSATION_MEDIA_DEFAULT;
  if (typeof query.kind === 'string' && query.kind.length > 0) {
    const mapped = CONVERSATION_MEDIA_BY_FILTER[query.kind];
    if (!mapped) throw badRequest('Unknown media kind');
    kinds = mapped;
  }
  let cursor: MediaCursor | null = null;
  if (query.cursor !== undefined) {
    cursor = decodeMediaCursor(query.cursor);
    if (!cursor) throw badRequest('Invalid media cursor');
  }
  return { kinds, limit: parseMediaLimit(query.limit), cursor };
}

/**
 * One page of shared media for a chat, newest message first. View-once media
 * is listed without a URL; its burn endpoint issues the one-time link. Purged
 * rows and media on tombstones or messages hidden by the caller stay out.
 */
export async function listConversationMedia(
  userId: string,
  conversationId: string,
  query: { kind?: unknown; cursor?: unknown; limit?: unknown },
): Promise<ConversationMediaPage> {
  const { kinds, limit, cursor } = parseMediaQuery(query);

  const conversation = await prisma.conversation.findFirst({
    where: {
      id: conversationId,
      deletedAt: null,
      participants: { some: { userId, leftAt: null } },
    },
    select: { id: true },
  });
  if (!conversation) throw notFound('Conversation not found');

  // Shared media from a blocked sender stays out of the blocker's panel.
  const blocked = await blockedIdsFor(userId);
  const messageWhere: Prisma.MessageWhereInput = {
    conversationId,
    deletedForEveryone: false,
    deletedAt: null,
    hides: { none: { userId } },
    ...(blocked.size > 0 ? { senderId: { notIn: [...blocked] } } : {}),
  };
  const rows = await prisma.attachment.findMany({
    where: {
      purgedAt: null,
      kind: { in: kinds },
      // The cursor is exclusive: the next page starts below the last row's
      // message time, with the attachment id breaking ties inside one message.
      ...(cursor
        ? {
            OR: [
              { message: { ...messageWhere, createdAt: { lt: cursor.createdAt } } },
              {
                message: { ...messageWhere, createdAt: cursor.createdAt },
                id: { lt: cursor.id },
              },
            ],
          }
        : { message: messageWhere }),
    },
    include: { message: { select: { id: true, createdAt: true } } },
    orderBy: [{ message: { createdAt: 'desc' } }, { id: 'desc' }],
    take: limit + 1,
  });

  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const media = page
    .filter(
      (row): row is typeof row & { message: { id: string; createdAt: Date } } =>
        row.message !== null,
    )
    .map(
      (row): ConversationMediaItemDTO => ({
        ...toAttachmentDTO(row),
        messageId: row.message.id,
        createdAt: row.message.createdAt.toISOString(),
      }),
    );

  return {
    media,
    hasMore,
    nextCursor:
      hasMore && last?.message
        ? encodeMediaCursor(last.message.createdAt, last.id)
        : null,
  };
}

/**
 * One page of shared media across every chat the caller is still in. Each item
 * carries its chat id and display name so the Media tab can group and link it.
 * The same participant, block, hidden-message and tombstone rules apply.
 */
export async function listGalleryMedia(
  userId: string,
  query: { kind?: unknown; cursor?: unknown; limit?: unknown; q?: unknown },
): Promise<GalleryMediaPage> {
  const { kinds, limit, cursor } = parseMediaQuery(query);
  const search = parseGallerySearch(query.q);
  const blocked = await blockedIdsFor(userId);
  const messageWhere: Prisma.MessageWhereInput = {
    conversation: {
      deletedAt: null,
      participants: { some: { userId, leftAt: null } },
    },
    deletedForEveryone: false,
    deletedAt: null,
    hides: { none: { userId } },
    ...(blocked.size > 0 ? { senderId: { notIn: [...blocked] } } : {}),
  };
  const filters: Prisma.AttachmentWhereInput[] = [
    { purgedAt: null, kind: { in: kinds }, message: messageWhere },
  ];
  if (cursor) {
    filters.push({
      OR: [
        { message: { ...messageWhere, createdAt: { lt: cursor.createdAt } } },
        {
          message: { ...messageWhere, createdAt: cursor.createdAt },
          id: { lt: cursor.id },
        },
      ],
    });
  }
  if (search) {
    // Search matches a chat title, another member's display name, or the file
    // type text (for example `pdf` or `image`). It runs in the query, so pages
    // still hold only matches and the cursor stays correct.
    filters.push({
      OR: [
        { mimeType: { contains: search, mode: 'insensitive' } },
        {
          message: {
            conversation: {
              OR: [
                { title: { contains: search, mode: 'insensitive' } },
                {
                  participants: {
                    some: {
                      leftAt: null,
                      userId: { not: userId },
                      user: { displayName: { contains: search, mode: 'insensitive' } },
                    },
                  },
                },
              ],
            },
          },
        },
      ],
    });
  }
  const rows = await prisma.attachment.findMany({
    where: { AND: filters },
    include: {
      message: {
        select: {
          id: true,
          createdAt: true,
          conversation: {
            select: {
              id: true,
              type: true,
              title: true,
              participants: {
                where: { leftAt: null, userId: { not: userId } },
                select: { user: { select: { displayName: true } } },
                orderBy: { joinedAt: 'asc' },
                take: 1,
              },
            },
          },
        },
      },
    },
    orderBy: [{ message: { createdAt: 'desc' } }, { id: 'desc' }],
    take: limit + 1,
  });

  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const media: GalleryMediaItemDTO[] = [];
  for (const row of page) {
    if (!row.message) continue;
    const conversation = row.message.conversation;
    const title = conversation.title?.trim();
    const conversationName =
      title ||
      conversation.participants[0]?.user.displayName ||
      (conversation.type === 'GROUP' ? 'Group chat' : 'Direct chat');
    media.push({
      ...toAttachmentDTO(row),
      messageId: row.message.id,
      createdAt: row.message.createdAt.toISOString(),
      conversationId: conversation.id,
      conversationName,
    });
  }

  return {
    media,
    hasMore,
    nextCursor:
      hasMore && last?.message
        ? encodeMediaCursor(last.message.createdAt, last.id)
        : null,
  };
}

export interface ResolvedMedia {
  key: string;
  mimeType: string;
  sizeBytes: number;
  viewOnce: boolean;
  kind: AttachmentKind;
}

export async function resolveMedia(
  attachmentId: string,
  variantRaw: unknown,
  token: string | undefined,
): Promise<ResolvedMedia> {
  const variant = variantRaw === 'thumb' ? 'thumb' : 'full';
  if (!verifyMediaToken(attachmentId, variant, token)) {
    throw new AppError(401, 'MEDIA_TOKEN_INVALID', 'This media link has expired');
  }

  const attachment = await prisma.attachment.findUnique({
    where: { id: attachmentId },
    include: { message: { select: { deletedForEveryone: true, deletedAt: true } } },
  });
  if (!attachment) return resolveStoryMedia(attachmentId, variant);
  assertMediaAvailable(attachment);

  const key = variant === 'thumb' ? attachment.thumbnailKey : attachment.storageKey;
  if (!key) throw notFound('This attachment has no thumbnail');

  return {
    key,
    mimeType: variant === 'thumb' ? 'image/jpeg' : attachment.mimeType,
    sizeBytes: Number(attachment.sizeBytes),
    viewOnce: attachment.viewOnce,
    kind: variant === 'thumb' ? 'IMAGE' : attachment.kind,
  };
}

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
};

/**
 * Story media is signed with the story id. Expiry is checked on every read, so
 * a story stops loading the moment its 24 hours are over, even before the
 * sweep has removed the objects.
 */
async function resolveStoryMedia(
  storyId: string,
  variant: 'full' | 'thumb',
): Promise<ResolvedMedia> {
  const story = await prisma.story.findUnique({
    where: { id: storyId },
    select: {
      storageKey: true,
      thumbnailKey: true,
      expiresAt: true,
      deletedAt: true,
    },
  });
  if (!story) throw notFound('Attachment not found');
  if (story.deletedAt || story.expiresAt <= new Date()) {
    throw notFound('This story has expired');
  }

  const key = variant === 'thumb' ? story.thumbnailKey : story.storageKey;
  if (!key) throw notFound('This story has no media');

  const extension = key.split('.').pop()?.toLowerCase() ?? '';
  return {
    key,
    mimeType:
      variant === 'thumb' ? 'image/jpeg' : (MIME_BY_EXTENSION[extension] ?? 'application/octet-stream'),
    sizeBytes: 0,
    viewOnce: false,
    kind: 'IMAGE',
  };
}
