import type { StorySweepResult } from '@voidlink/shared';
import { env } from '../config/env';
import { logger } from '../lib/logger';
import { emitStoryExpired } from '../lib/realtime';
import { deleteObject } from '../lib/storage';
import * as repo from '../repositories/stories.repo';

function isMissingObject(error: unknown): boolean {
  const name = (error as { name?: string })?.name;
  const code = (error as { Code?: string })?.Code;
  return (
    name === 'NoSuchKey' ||
    name === 'NotFound' ||
    code === 'NoSuchKey' ||
    code === 'NotFound'
  );
}

/**
 * Reclaims expired stories. Media goes first; the tombstone is written only
 * after every object is gone, so a failed pass retries instead of leaving
 * orphaned bytes behind. Expiry is always also enforced on read, so a story
 * stops being served at `expiresAt` even if this sweep has not run yet.
 */
export async function sweepStories(now: Date = new Date()): Promise<StorySweepResult> {
  const result: StorySweepResult = { storiesExpired: 0, objectsRemoved: 0, failures: 0 };
  const rows = await repo.expiredStories(now, env.STORY_SWEEP_BATCH);

  for (const row of rows) {
    let purged = true;
    for (const key of new Set(
      [row.storageKey, row.thumbnailKey].filter((value): value is string => Boolean(value)),
    )) {
      try {
        await deleteObject(key);
        result.objectsRemoved += 1;
      } catch (error) {
        if (isMissingObject(error)) continue;
        purged = false;
        result.failures += 1;
        logger.warn('story purge failed; will retry', {
          storyId: row.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    if (!purged) continue;

    try {
      if ((await repo.markExpired(row.id, now)) > 0) {
        result.storiesExpired += 1;
        emitStoryExpired(row.authorId, { storyId: row.id, authorId: row.authorId });
      }
    } catch (error) {
      result.failures += 1;
      logger.warn('story expiry bookkeeping failed; will retry', {
        storyId: row.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (result.storiesExpired || result.failures)
    logger.info('story sweep finished', { ...result });
  return result;
}

let timer: NodeJS.Timeout | null = null;

export function startStorySweep(): void {
  if (env.STORY_SWEEP_DISABLED) {
    logger.info('story sweep disabled');
    return;
  }
  if (timer) return;

  const run = () => {
    void sweepStories().catch((error) => {
      logger.warn('story sweep failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  };

  timer = setInterval(run, env.STORY_SWEEP_INTERVAL_SECONDS * 1000);
  timer.unref();
  const initial = setTimeout(run, 10_000);
  initial.unref();
  logger.info('story sweep scheduled', {
    intervalSeconds: env.STORY_SWEEP_INTERVAL_SECONDS,
  });
}
