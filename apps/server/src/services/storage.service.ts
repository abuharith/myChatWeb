import type {
  AdminStorageDTO,
  AdminStorageDiskDTO,
  AdminStorageFileDTO,
  AdminStorageUserDTO,
  OldMediaCleanupResultDTO,
  OldMediaPreviewDTO,
} from '@voidlink/shared';
import type { Prisma } from '../generated/prisma/client';
import { env } from '../config/env';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { readDisk } from './host-health.service';
import { reclaimAttachment, type MediaSweepResult } from './media-lifecycle.service';

/** Rows handled in one batch, so a cleanup run never loads the whole media table. */
export const CLEANUP_BATCH_SIZE = 100;
/** Stop after this many batches; the admin runs it again if media still remains. */
export const CLEANUP_MAX_BATCHES = 20;
const TOP_USERS = 20;
const LARGEST_FILES = 20;

function cutoffFor(olderThanDays: number, now: Date): Date {
  return new Date(now.getTime() - olderThanDays * 86_400_000);
}

/**
 * Pinned messages are kept by the cleanup tool: a pin is a deliberate keep.
 * Attachments without a message (chat avatars, unsent uploads) have no pin and
 * are included.
 */
function oldMediaWhere(cutoff: Date): Prisma.AttachmentWhereInput {
  return {
    purgedAt: null,
    createdAt: { lte: cutoff },
    NOT: { message: { pinnedAt: { not: null } } },
  };
}

/**
 * Turn a raw disk reading into the DTO. Some hosts or sandboxes cannot statfs
 * the configured path; the panel then shows that the free space is unknown
 * instead of failing the request.
 */
function diskFromReading(reading: { totalBytes: number; freeBytes: number }): AdminStorageDiskDTO {
  const totalBytes = Math.max(0, reading.totalBytes);
  const freeBytes = Math.min(totalBytes, Math.max(0, reading.freeBytes));
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const usedPercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0;
  return {
    ok: usedPercent < env.DISK_WARN_PERCENT,
    path: env.DISK_PATH,
    totalBytes,
    usedBytes,
    freeBytes,
    usedPercent,
    warnAtPercent: env.DISK_WARN_PERCENT,
  };
}

/**
 * Storage report for the admin screen: chat-media bytes recorded in the
 * database (attachments not yet purged), the top accounts by bytes, the
 * largest files, and the host disk reading when it can be read. Thumbnails,
 * video conversions and link-preview images are stored in S3 but have no
 * recorded size, so they are not in these numbers.
 */
export async function storageReport(
  now: Date = new Date(),
  readDiskFn: (path: string) => { totalBytes: number; freeBytes: number } = readDisk,
): Promise<AdminStorageDTO> {
  const [total, userRows, largestRows] = await Promise.all([
    prisma.attachment.aggregate({
      where: { purgedAt: null },
      _count: { _all: true },
      _sum: { sizeBytes: true },
    }),
    prisma.$queryRaw<
      Array<{
        userId: string | null;
        username: string | null;
        displayName: string | null;
        fileCount: number;
        bytes: bigint;
      }>
    >`
      SELECT COALESCE(u."userId", m."senderId") AS "userId",
             us.username AS username,
             us."displayName" AS "displayName",
             COUNT(*)::int AS "fileCount",
             COALESCE(SUM(a."sizeBytes"), 0)::bigint AS bytes
      FROM "attachments" a
      LEFT JOIN "uploads" u ON u.id = a."uploadId"
      LEFT JOIN "messages" m ON m.id = a."messageId"
      LEFT JOIN "users" us ON us.id = COALESCE(u."userId", m."senderId")
      WHERE a."purgedAt" IS NULL
      GROUP BY 1, us.username, us."displayName"
      ORDER BY bytes DESC
      LIMIT ${TOP_USERS}
    `,
    prisma.attachment.findMany({
      where: { purgedAt: null },
      orderBy: [{ sizeBytes: 'desc' }, { id: 'asc' }],
      take: LARGEST_FILES,
      select: {
        id: true,
        kind: true,
        mimeType: true,
        sizeBytes: true,
        createdAt: true,
        viewOnce: true,
        upload: { select: { userId: true } },
        message: {
          select: { sender: { select: { id: true, username: true, displayName: true } } },
        },
      },
    }),
  ]);

  const users: AdminStorageUserDTO[] = userRows.map((row) => ({
    userId: row.userId,
    username: row.username,
    displayName: row.displayName,
    fileCount: Number(row.fileCount),
    bytes: Number(row.bytes),
  }));

  // Uploads carry a plain userId (no relation), so owners come from two places:
  // the uploader first, then the sender of the message the file hangs on.
  const ownerIds = [
    ...new Set(
      largestRows
        .map((row) => row.upload?.userId ?? row.message?.sender?.id ?? null)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const owners =
    ownerIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: ownerIds } },
          select: { id: true, username: true, displayName: true },
        })
      : [];
  const ownerById = new Map(owners.map((owner) => [owner.id, owner]));

  const largest: AdminStorageFileDTO[] = largestRows.map((row) => {
    const ownerId = row.upload?.userId ?? row.message?.sender?.id ?? null;
    return {
      id: row.id,
      kind: row.kind,
      mimeType: row.mimeType,
      sizeBytes: Number(row.sizeBytes),
      createdAt: row.createdAt.toISOString(),
      viewOnce: row.viewOnce,
      owner: ownerId ? (ownerById.get(ownerId) ?? null) : null,
    };
  });

  let disk: AdminStorageDiskDTO | null;
  try {
    disk = diskFromReading(readDiskFn(env.DISK_PATH));
  } catch {
    disk = null;
  }

  return {
    total: {
      attachments: total._count._all,
      bytes: Number(total._sum.sizeBytes ?? 0),
    },
    users,
    largest,
    disk,
    generatedAt: now.toISOString(),
  };
}

/** Dry run: counts attachments older than the cutoff. Deletes nothing. */
export async function previewOldMedia(
  olderThanDays: number,
  now: Date = new Date(),
): Promise<OldMediaPreviewDTO> {
  const cutoff = cutoffFor(olderThanDays, now);
  const totals = await prisma.attachment.aggregate({
    where: oldMediaWhere(cutoff),
    _count: { _all: true },
    _sum: { sizeBytes: true },
  });
  return {
    olderThanDays,
    cutoff: cutoff.toISOString(),
    attachments: totals._count._all,
    bytes: Number(totals._sum.sizeBytes ?? 0),
  };
}

/**
 * Deletes chat media older than the cutoff: the stored objects (original,
 * thumbnail, transcode) are removed from S3, and the attachment row keeps a
 * `purgedAt` tombstone so the chat still shows the message without the media.
 * Pinned messages are skipped. Runs in bounded batches; the result says how
 * many old attachments remain. Every run that changes something goes in the
 * moderation log with no target account.
 */
export async function deleteOldMedia(
  actorId: string,
  olderThanDays: number,
  now: Date = new Date(),
): Promise<OldMediaCleanupResultDTO> {
  const cutoff = cutoffFor(olderThanDays, now);
  const where = oldMediaWhere(cutoff);
  const sweep: MediaSweepResult = {
    attachmentsPurged: 0,
    uploadsExpired: 0,
    objectsRemoved: 0,
    failures: 0,
  };
  const failedIds: string[] = [];
  let removed = 0;
  let bytes = 0;

  for (let batchIndex = 0; batchIndex < CLEANUP_MAX_BATCHES; batchIndex += 1) {
    const batch = await prisma.attachment.findMany({
      where: {
        ...where,
        ...(failedIds.length > 0 ? { id: { notIn: failedIds } } : {}),
      },
      select: {
        id: true,
        storageKey: true,
        thumbnailKey: true,
        transcodeKey: true,
        messageId: true,
        uploadId: true,
        sizeBytes: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: CLEANUP_BATCH_SIZE,
    });
    if (batch.length === 0) break;

    let progressed = 0;
    for (const row of batch) {
      const purged = await reclaimAttachment(row, now, sweep);
      if (purged) {
        progressed += 1;
        removed += 1;
        bytes += Number(row.sizeBytes);
      } else {
        // Leave a failed row for a later run instead of retrying it in this loop.
        failedIds.push(row.id);
      }
    }
    if (progressed === 0) break;
    if (batch.length < CLEANUP_BATCH_SIZE) break;
  }

  const remaining = await prisma.attachment.count({
    where: {
      ...where,
      ...(failedIds.length > 0 ? { id: { notIn: failedIds } } : {}),
    },
  });

  const result: OldMediaCleanupResultDTO = {
    olderThanDays,
    cutoff: cutoff.toISOString(),
    removed,
    bytes,
    failures: sweep.failures,
    remaining,
  };

  if (removed > 0 || sweep.failures > 0) {
    await prisma.moderationAction.create({
      data: {
        actorId,
        targetUserId: null,
        action: 'DELETE_OLD_MEDIA',
        reason: `Deleted media older than ${olderThanDays} days`,
        metadata: {
          olderThanDays,
          cutoff: result.cutoff,
          removed,
          bytes,
          failures: sweep.failures,
          remaining,
        },
      },
    });
    logger.info('admin cleaned old media', {
      actorId,
      olderThanDays,
      removed,
      bytes,
      failures: sweep.failures,
      remaining,
    });
  }

  return result;
}
