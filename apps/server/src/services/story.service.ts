import {
  STORY_TTL_MS,
  type CreateStoryInput,
  type StoryDTO,
  type StoryFeedDTO,
  type StoryGroupDTO,
  type StoryViewsDTO,
} from '@voidlink/shared';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { mediaUrl } from '../lib/media-signing';
import { prisma } from '../lib/prisma';
import { emitStory } from '../lib/realtime';
import * as repo from '../repositories/stories.repo';
import { toUserSummary } from './dto';
import * as mediaService from './media.service';
import { ensure as settingsOf } from '../repositories/settings.repo';

function toStory(row: repo.StoryRow, viewerId: string): StoryDTO {
  const own = row.authorId === viewerId;
  return {
    id: row.id,
    author: toUserSummary(row.author),
    kind: row.kind,
    caption: row.caption,
    background: row.background,
    durationMs: row.durationMs,
    visibility: row.visibility,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    mediaUrl: row.storageKey ? mediaUrl(row.id, 'full') : null,
    thumbnailUrl: row.thumbnailKey
      ? mediaUrl(row.id, 'thumb')
      : row.storageKey && row.kind === 'IMAGE'
        ? mediaUrl(row.id, 'full')
        : null,
    blurhash: row.blurhash,
    viewed: own || row.views.length > 0,
    // Only the author needs the number; a viewer never learns who else looked.
    viewCount: own ? row._count.views : 0,
  };
}

export async function create(userId: string, input: CreateStoryInput): Promise<StoryDTO> {
  const settings = await settingsOf(userId);
  const visibility = input.visibility ?? settings.storyVisibility;

  let storageKey: string | null = null;
  let thumbnailKey: string | null = null;
  let blurhash: string | null = null;
  let durationMs = input.durationMs ?? null;

  if (input.kind !== 'TEXT') {
    const uploadId = input.uploadId;
    if (!uploadId) throw badRequest('Upload a photo or a video first');
    await mediaService.completeUpload(userId, uploadId, {});

    const attachment = await prisma.attachment.findUnique({
      where: { uploadId },
      select: {
        kind: true,
        storageKey: true,
        thumbnailKey: true,
        blurhash: true,
        durationMs: true,
      },
    });
    if (!attachment) throw notFound('Upload not found');
    if (attachment.kind !== input.kind) {
      throw badRequest(`A ${input.kind.toLowerCase()} story needs a matching upload`);
    }

    storageKey = attachment.storageKey;
    thumbnailKey = attachment.thumbnailKey;
    blurhash = attachment.blurhash;
    durationMs = durationMs ?? attachment.durationMs;
  }

  const row = await repo.createStory({
    authorId: userId,
    kind: input.kind,
    caption: input.caption ?? null,
    storageKey,
    thumbnailKey,
    blurhash,
    durationMs,
    background: input.background ?? null,
    visibility,
    expiresAt: new Date(Date.now() + STORY_TTL_MS),
  });

  const story = toStory(row, userId);
  // Only the accounts that can see it hear about it live; the feed is the truth.
  const audience = visibility === 'ONLY_ME' ? [] : await repo.contactIdsOf(userId);
  emitStory(audience, story);
  return story;
}

/**
 * The feed is grouped by author, oldest story first, so a viewer starts at the
 * beginning. Visibility is decided here, on the server, never in the client:
 * close-circle stories reach favourite contacts only, and only-me stays home.
 */
export async function feed(userId: string): Promise<StoryFeedDTO> {
  const [audience, blocked] = await Promise.all([
    repo.audienceOf(userId),
    repo.blockedWith(userId),
  ]);
  const authorIds = [userId, ...audience.keys()];
  const rows = await repo.feedRows(authorIds, userId, new Date());

  const groups = new Map<string, StoryGroupDTO>();
  for (const row of rows) {
    if (blocked.has(row.authorId)) continue;
    const own = row.authorId === userId;
    if (!own) {
      if (row.visibility === 'ONLY_ME') continue;
      if (row.visibility === 'CLOSE_CIRCLE' && !audience.get(row.authorId)) continue;
    }

    const story = toStory(row, userId);
    const group = groups.get(row.authorId);
    if (group) {
      group.stories.push(story);
      group.allViewed = group.allViewed && story.viewed;
    } else {
      groups.set(row.authorId, {
        author: story.author,
        stories: [story],
        allViewed: story.viewed,
      });
    }
  }

  return { groups: [...groups.values()] };
}

export async function markViewed(
  userId: string,
  storyId: string,
): Promise<{ viewCount: number }> {
  const row = await repo.findById(storyId, userId);
  if (!row || row.deletedAt || row.expiresAt <= new Date()) {
    throw notFound('This story has expired');
  }
  if (row.authorId === userId) return { viewCount: row._count.views };

  const audience = await repo.audienceOf(userId);
  if (!audience.has(row.authorId)) throw forbidden('This story is not for you');
  if (row.visibility === 'ONLY_ME') throw forbidden('This story is not for you');
  if (row.visibility === 'CLOSE_CIRCLE' && !audience.get(row.authorId)) {
    throw forbidden('This story is not for you');
  }
  if (await isBlocked(userId, row.authorId)) throw forbidden('This story is not for you');

  return { viewCount: await repo.recordView(storyId, userId) };
}

export async function views(userId: string, storyId: string): Promise<StoryViewsDTO> {
  const row = await repo.findById(storyId, userId);
  if (!row) throw notFound('Story not found');
  if (row.authorId !== userId)
    throw forbidden('Only the author can see who viewed a story');
  if (row.deletedAt || row.expiresAt <= new Date())
    throw notFound('This story has expired');

  const rows = await repo.listViews(storyId);
  return {
    views: rows.map((view) => ({
      user: toUserSummary(view.viewer),
      viewedAt: view.viewedAt.toISOString(),
      reactedWith: view.reactedWith,
    })),
    viewCount: rows.length,
  };
}

async function isBlocked(a: string, b: string): Promise<boolean> {
  const block = await prisma.block.findFirst({
    where: {
      OR: [
        { blockerId: a, blockedId: b },
        { blockerId: b, blockedId: a },
      ],
    },
    select: { id: true },
  });
  return Boolean(block);
}
