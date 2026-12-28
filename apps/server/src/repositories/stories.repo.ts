import type { Prisma, StoryKind } from '../generated/prisma/client';
import { prisma } from '../lib/prisma';
import { userSummarySelect } from '../services/dto';

/** Authors who list this account as a contact, with the author's close-circle flag. */
export async function audienceOf(viewerId: string) {
  const rows = await prisma.contact.findMany({
    where: { contactId: viewerId, deletedAt: null, owner: { deletedAt: null } },
    select: { ownerId: true, isFavorite: true },
  });
  return new Map(rows.map((row) => [row.ownerId, row.isFavorite]));
}

/** The accounts this one lists as contacts; they are the audience of a new story. */
export async function contactIdsOf(ownerId: string): Promise<string[]> {
  const rows = await prisma.contact.findMany({
    where: { ownerId, deletedAt: null },
    select: { contactId: true },
  });
  return rows.map((row) => row.contactId);
}

/** Everyone blocked either way, so a block hides stories in both directions. */
export async function blockedWith(userId: string): Promise<Set<string>> {
  const rows = await prisma.block.findMany({
    where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
    select: { blockerId: true, blockedId: true },
  });
  const ids = new Set<string>();
  for (const row of rows) {
    ids.add(row.blockerId === userId ? row.blockedId : row.blockerId);
  }
  return ids;
}

export const storyInclude = (viewerId: string) =>
  ({
    author: { select: userSummarySelect },
    _count: { select: { views: true } },
    views: { where: { viewerId }, select: { viewerId: true } },
  }) satisfies Prisma.StoryInclude;

export type StoryRow = Prisma.StoryGetPayload<{ include: ReturnType<typeof storyInclude> }>;

export async function feedRows(authorIds: string[], viewerId: string, now: Date) {
  return prisma.story.findMany({
    where: {
      authorId: { in: authorIds },
      deletedAt: null,
      expiresAt: { gt: now },
    },
    include: storyInclude(viewerId),
    orderBy: { createdAt: 'asc' },
  });
}

export async function findById(id: string, viewerId: string) {
  return prisma.story.findUnique({ where: { id }, include: storyInclude(viewerId) });
}

export async function createStory(data: {
  authorId: string;
  kind: StoryKind;
  caption: string | null;
  storageKey: string | null;
  thumbnailKey: string | null;
  blurhash: string | null;
  durationMs: number | null;
  background: string | null;
  visibility: 'CONTACTS' | 'CLOSE_CIRCLE' | 'ONLY_ME';
  expiresAt: Date;
}) {
  return prisma.story.create({
    data: { ...data, caption: data.caption ?? undefined },
    include: storyInclude(data.authorId),
  });
}

/** A second look at the same story updates one row instead of adding another. */
export async function recordView(storyId: string, viewerId: string): Promise<number> {
  await prisma.storyView.upsert({
    where: { storyId_viewerId: { storyId, viewerId } },
    update: {},
    create: { storyId, viewerId },
  });
  return prisma.storyView.count({ where: { storyId } });
}

export async function listViews(storyId: string) {
  return prisma.storyView.findMany({
    where: { storyId },
    select: { viewedAt: true, reactedWith: true, viewer: { select: userSummarySelect } },
    orderBy: { viewedAt: 'asc' },
  });
}

export async function expiredStories(now: Date, take: number) {
  return prisma.story.findMany({
    where: { deletedAt: null, expiresAt: { lte: now } },
    select: { id: true, authorId: true, storageKey: true, thumbnailKey: true },
    orderBy: { expiresAt: 'asc' },
    take,
  });
}

/** Only one pass can claim a story, so two instances never count it twice. */
export async function markExpired(id: string, now: Date): Promise<number> {
  const result = await prisma.story.updateMany({
    where: { id, deletedAt: null },
    data: { deletedAt: now, storageKey: null, thumbnailKey: null },
  });
  return result.count;
}
