import type { Prisma, ReportCategory } from '../generated/prisma/client';
import { prisma } from '../lib/prisma';
import { userSummarySelect } from '../services/dto';

const contactSelect = {
  alias: true,
  isFavorite: true,
  createdAt: true,
  contact: { select: userSummarySelect },
} satisfies Prisma.ContactSelect;

export type ContactRow = Prisma.ContactGetPayload<{ select: typeof contactSelect }>;

const blockSelect = {
  reason: true,
  createdAt: true,
  blocked: { select: userSummarySelect },
} satisfies Prisma.BlockSelect;

export type BlockRow = Prisma.BlockGetPayload<{ select: typeof blockSelect }>;

const reportSelect = {
  id: true,
  category: true,
  details: true,
  status: true,
  createdAt: true,
  reportedUser: { select: userSummarySelect },
} satisfies Prisma.ReportSelect;

export type ReportRow = Prisma.ReportGetPayload<{ select: typeof reportSelect }>;

export async function listContacts(ownerId: string) {
  return prisma.contact.findMany({
    where: { ownerId, deletedAt: null },
    select: contactSelect,
    orderBy: [{ isFavorite: 'desc' }, { createdAt: 'asc' }],
  });
}

export async function findContact(ownerId: string, contactId: string) {
  return prisma.contact.findUnique({
    where: { ownerId_contactId: { ownerId, contactId } },
    select: contactSelect,
  });
}

/** Adding someone who was removed before revives the row, never duplicates it. */
export async function saveContact(ownerId: string, contactId: string) {
  return prisma.contact.upsert({
    where: { ownerId_contactId: { ownerId, contactId } },
    update: { deletedAt: null },
    create: { ownerId, contactId },
    select: contactSelect,
  });
}

export async function updateContact(
  ownerId: string,
  contactId: string,
  data: { alias?: string | null; isFavorite?: boolean },
) {
  await prisma.contact.update({
    where: { ownerId_contactId: { ownerId, contactId } },
    data,
  });
  return findContact(ownerId, contactId);
}

export async function removeContact(ownerId: string, contactId: string): Promise<number> {
  const result = await prisma.contact.updateMany({
    where: { ownerId, contactId, deletedAt: null },
    data: { deletedAt: new Date() },
  });
  return result.count;
}

/** True when `ownerId` lists `contactId` as a live contact. */
export async function isContact(ownerId: string, contactId: string): Promise<boolean> {
  const row = await prisma.contact.findFirst({
    where: { ownerId, contactId, deletedAt: null },
    select: { id: true },
  });
  return Boolean(row);
}

export async function listBlocks(blockerId: string) {
  return prisma.block.findMany({
    where: { blockerId },
    select: blockSelect,
    orderBy: { createdAt: 'desc' },
  });
}

/** Everyone blocked either way, so a block hides a contact from both lists. */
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

export async function saveBlock(
  blockerId: string,
  blockedId: string,
  reason: string | null,
) {
  return prisma.block.upsert({
    where: { blockerId_blockedId: { blockerId, blockedId } },
    update: { reason },
    create: { blockerId, blockedId, reason },
    select: blockSelect,
  });
}

export async function removeBlock(blockerId: string, blockedId: string): Promise<number> {
  const result = await prisma.block.deleteMany({ where: { blockerId, blockedId } });
  return result.count;
}

export async function saveReport(data: {
  reporterId: string;
  reportedUserId: string;
  category: ReportCategory;
  details: string | null;
}) {
  return prisma.report.create({ data, select: reportSelect });
}

export async function listReports(reporterId: string) {
  return prisma.report.findMany({
    where: { reporterId },
    select: reportSelect,
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
}
