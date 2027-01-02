import { DATA_EXPORT_TTL_SECONDS, type DataExportDTO } from '@voidlink/shared';
import { AppError, conflict, notFound } from '../lib/errors';
import { exportDownloadUrl, verifyExportToken } from '../lib/media-signing';
import { prisma } from '../lib/prisma';
import { deleteObject, putObject } from '../lib/storage';
import { buildZip, type ZipEntry } from '../lib/zip';
import { blockedIdsFor } from '../repositories/users.repo';
import * as settingsService from './settings.service';

/**
 * Data export (WP-F F6). One zip per account holds the profile and settings,
 * the chats and messages the account can still see, and a list of its media
 * (metadata only, not the files). The zip sits in the private media bucket
 * under a fixed key, so a new export overwrites the old one, and the signed
 * download link works for one hour.
 */
const EXPORT_MESSAGE_LIMIT = 50_000;

/** Accounts with a zip being built right now; a second request gets 409. */
const building = new Set<string>();

/** Pending delete timers, one per account, so a newer export is not removed early. */
const expiryTimers = new Map<string, NodeJS.Timeout>();

function exportKey(userId: string): string {
  return `exports/${userId}.zip`;
}

export function exportFileName(now = new Date()): string {
  return `voidlink-export-${now.toISOString().slice(0, 10)}.zip`;
}

async function collectExport(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      username: true,
      displayName: true,
      email: true,
      avatarUrl: true,
      bannerUrl: true,
      bio: true,
      statusText: true,
      role: true,
      createdAt: true,
    },
  });
  if (!user) throw notFound('Account not found');

  const settings = await settingsService.get(userId);
  const blocked = await blockedIdsFor(userId);

  const conversations = await prisma.conversation.findMany({
    where: {
      deletedAt: null,
      participants: { some: { userId, leftAt: null } },
    },
    select: {
      id: true,
      type: true,
      title: true,
      description: true,
      createdAt: true,
      participants: {
        where: { leftAt: null },
        select: {
          role: true,
          user: { select: { username: true, displayName: true } },
        },
        orderBy: { joinedAt: 'asc' },
      },
    },
    orderBy: { createdAt: 'desc' },
  });
  const conversationIds = conversations.map((conversation) => conversation.id);

  // Same visibility rules as the chat list and the gallery: no tombstoned
  // messages, no "delete for me" rows, and no messages from blocked accounts.
  const visibleMessage = {
    conversationId: { in: conversationIds },
    deletedForEveryone: false,
    deletedAt: null,
    hides: { none: { userId } },
    ...(blocked.size > 0 ? { senderId: { notIn: [...blocked] } } : {}),
  };

  const messages =
    conversationIds.length === 0
      ? []
      : await prisma.message.findMany({
          where: visibleMessage,
          select: {
            id: true,
            conversationId: true,
            type: true,
            body: true,
            createdAt: true,
            editedAt: true,
            sender: { select: { username: true, displayName: true } },
            attachments: {
              where: { purgedAt: null, openedAt: null },
              select: { kind: true, mimeType: true, sizeBytes: true },
            },
          },
          // Newest first for the cap, then reversed to chat order below.
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: EXPORT_MESSAGE_LIMIT,
        });

  const media =
    conversationIds.length === 0
      ? []
      : await prisma.attachment.findMany({
          where: {
            purgedAt: null,
            openedAt: null,
            message: {
              conversationId: { in: conversationIds },
              deletedForEveryone: false,
              deletedAt: null,
              hides: { none: { userId } },
              ...(blocked.size > 0 ? { senderId: { notIn: [...blocked] } } : {}),
            },
          },
          select: {
            id: true,
            messageId: true,
            kind: true,
            mimeType: true,
            sizeBytes: true,
            width: true,
            height: true,
            durationMs: true,
            viewOnce: true,
            message: { select: { conversationId: true, createdAt: true } },
          },
          orderBy: [{ message: { createdAt: 'desc' } }, { id: 'desc' }],
        });

  const messagesByChat = new Map<string, typeof messages>();
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    const list = messagesByChat.get(message.conversationId) ?? [];
    list.push(message);
    messagesByChat.set(message.conversationId, list);
  }

  const exportedAt = new Date().toISOString();
  return {
    exportedAt,
    profile: {
      exportedAt,
      account: { ...user, createdAt: user.createdAt.toISOString() },
      settings,
    },
    chats: {
      exportedAt,
      chats: conversations.map((conversation) => ({
        id: conversation.id,
        type: conversation.type,
        title: conversation.title,
        description: conversation.description,
        createdAt: conversation.createdAt.toISOString(),
        participants: conversation.participants.map((participant) => ({
          username: participant.user.username,
          displayName: participant.user.displayName,
          role: participant.role,
        })),
        messages: (messagesByChat.get(conversation.id) ?? []).map((message) => ({
          id: message.id,
          sender: message.sender,
          type: message.type,
          body: message.body,
          createdAt: message.createdAt.toISOString(),
          editedAt: message.editedAt ? message.editedAt.toISOString() : null,
          attachments: message.attachments.map((attachment) => ({
            kind: attachment.kind,
            mimeType: attachment.mimeType,
            sizeBytes: Number(attachment.sizeBytes),
          })),
        })),
      })),
    },
    media: {
      exportedAt,
      note: 'Media metadata only. Photos, videos, voice notes and files are not in this zip.',
      media: media
        .filter(
          (
            attachment,
          ): attachment is typeof attachment & {
            message: { conversationId: string; createdAt: Date };
          } => attachment.message !== null,
        )
        .map((attachment) => ({
          id: attachment.id,
          conversationId: attachment.message.conversationId,
          messageId: attachment.messageId,
          kind: attachment.kind,
          mimeType: attachment.mimeType,
          sizeBytes: Number(attachment.sizeBytes),
          width: attachment.width,
          height: attachment.height,
          durationMs: attachment.durationMs,
          viewOnce: attachment.viewOnce,
          createdAt: attachment.message.createdAt.toISOString(),
        })),
    },
  };
}

const README = `VoidLink data export
====================

This zip holds the data of one account, made on request from Settings > Privacy.

Files:
- profile.json  account profile and settings
- chats.json    chats and the messages the account can see, oldest first
- media.json    a list of the account's media (type, size and chat); the media
                files themselves are NOT included

Not included: messages deleted for everyone, messages hidden with "delete for
me", messages from accounts you blocked, view-once media you already opened,
and media an admin removed. Passwords, recovery codes and session tokens are
never exported.

The download link for this zip works for 1 hour.
`;

async function buildExportZip(userId: string): Promise<Buffer> {
  const data = await collectExport(userId);
  const entries: ZipEntry[] = [
    { name: 'README.txt', data: README },
    { name: 'profile.json', data: JSON.stringify(data.profile, null, 2) },
    { name: 'chats.json', data: JSON.stringify(data.chats, null, 2) },
    { name: 'media.json', data: JSON.stringify(data.media, null, 2) },
  ];
  return buildZip(entries);
}

export async function requestExport(userId: string): Promise<DataExportDTO> {
  if (building.has(userId)) {
    throw conflict('An export is already being made. Wait for it to finish.');
  }
  building.add(userId);
  try {
    const zip = await buildExportZip(userId);
    const key = exportKey(userId);
    await putObject(key, zip, 'application/zip');

    const previous = expiryTimers.get(userId);
    if (previous) clearTimeout(previous);
    const timer = setTimeout(() => {
      expiryTimers.delete(userId);
      void deleteObject(key).catch(() => {});
    }, DATA_EXPORT_TTL_SECONDS * 1000);
    // A pending delete must not keep the process (or a test) alive.
    timer.unref();
    expiryTimers.set(userId, timer);

    const { url, expiresAt } = exportDownloadUrl(userId);
    return { url, fileName: exportFileName(), sizeBytes: zip.length, expiresAt };
  } finally {
    building.delete(userId);
  }
}

/** Checks the signed link; the object itself is read by the controller. */
export function resolveExport(
  userId: string,
  token: string | undefined,
): { key: string; fileName: string } {
  if (!verifyExportToken(userId, token)) {
    throw new AppError(
      401,
      'EXPORT_LINK_INVALID',
      'This download link has expired. Make a new export.',
    );
  }
  return { key: exportKey(userId), fileName: exportFileName() };
}
