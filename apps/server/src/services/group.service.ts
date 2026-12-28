import { randomBytes, randomUUID } from 'node:crypto';
import type {
  AddGroupMemberInput,
  ConversationDTO,
  CreateInviteInput,
  InviteDTO,
  InvitePreviewDTO,
  InviteState,
  MuteConversationInput,
  ParticipantRole,
  SetGroupMemberRoleInput,
  UpdateGroupInput,
} from '@voidlink/shared';
import { LIMITS, MUTE_DURATIONS } from '@voidlink/shared';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { prisma } from '../lib/prisma';
import { mediaUrl } from '../lib/media-signing';
import {
  emitConversationRemoved,
  emitConversationToUser,
  emitConversationUpdate,
  emitMessage,
  removeUserFromConversationRoom,
} from '../lib/realtime';
import { createSystemMessage } from '../repositories/messages.repo';
import { findBlockBetween } from '../repositories/users.repo';
import { conversationInclude, toMessage } from './dto';
import { dtoFor } from './conversation.service';
import type { ConversationInvite } from '../generated/prisma/client';

type GroupConversation = Awaited<
  ReturnType<typeof prisma.conversation.findFirst<{ include: typeof conversationInclude }>>
>;

async function loadConversation(conversationId: string) {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, deletedAt: null },
    include: conversationInclude,
  });
  if (!conversation) throw notFound('Conversation not found');
  return conversation;
}

function actorIn(conversation: NonNullable<GroupConversation>, userId: string) {
  const participant = conversation.participants.find((row) => row.userId === userId);
  if (!participant) throw notFound('Conversation not found');
  return participant;
}

/** Every group action needs a live GROUP chat and a current member. */
async function requireGroupMember(conversationId: string, userId: string) {
  const conversation = await loadConversation(conversationId);
  if (conversation.type !== 'GROUP') throw notFound('Group not found');
  const actor = actorIn(conversation, userId);
  return { conversation, actor, actorName: actor.user.displayName };
}

function requireManager(role: ParticipantRole, action = 'manage this group') {
  if (role === 'MEMBER') throw forbidden(`Only group admins can ${action}`);
}

async function postSystemMessage(conversationId: string, body: string) {
  const row = await createSystemMessage(conversationId, body);
  emitMessage(conversationId, toMessage(row, ''), { group: true });
}

async function broadcastUpdate(conversationId: string, userIds: string[]) {
  for (const userId of [...new Set(userIds)]) {
    emitConversationUpdate(userId, await dtoFor(conversationId, userId));
  }
}

async function activeUserIds(conversationId: string): Promise<string[]> {
  const rows = await prisma.participant.findMany({
    where: { conversationId, leftAt: null },
    select: { userId: true },
  });
  return rows.map((row) => row.userId);
}

async function syncMemberCount(conversationId: string): Promise<number> {
  const count = await prisma.participant.count({
    where: { conversationId, leftAt: null },
  });
  await prisma.conversation.update({ where: { id: conversationId }, data: { memberCount: count } });
  return count;
}

/** Updates group title, description and photo; each real change posts a note. */
export async function updateInfo(
  userId: string,
  conversationId: string,
  input: UpdateGroupInput,
): Promise<ConversationDTO> {
  const { conversation, actor, actorName } = await requireGroupMember(conversationId, userId);
  requireManager(actor.role, 'change group info');

  if (input.avatarAttachmentId) {
    const attachment = await prisma.attachment.findUnique({
      where: { id: input.avatarAttachmentId },
      include: { upload: { select: { userId: true } } },
    });
    if (!attachment || attachment.purgedAt || attachment.kind !== 'IMAGE') {
      throw badRequest('Choose an uploaded image for the group photo');
    }
    if (attachment.upload?.userId !== userId) {
      throw forbidden('You can only use your own uploads');
    }
  }

  const data: {
    title?: string;
    description?: string | null;
    avatarAttachmentId?: string | null;
  } = {};
  const notes: string[] = [];

  if (input.title !== undefined && input.title !== conversation.title) {
    data.title = input.title;
    notes.push(`${actorName} renamed the group to "${input.title}"`);
  }
  if (input.description !== undefined) {
    const next = input.description ? input.description : null;
    if (next !== conversation.description) {
      data.description = next;
      notes.push(`${actorName} changed the description`);
    }
  }
  if (
    input.avatarAttachmentId !== undefined &&
    input.avatarAttachmentId !== conversation.avatarAttachmentId
  ) {
    data.avatarAttachmentId = input.avatarAttachmentId;
    notes.push(`${actorName} changed the group photo`);
  }

  if (notes.length === 0) return dtoFor(conversationId, userId);

  await prisma.conversation.update({ where: { id: conversationId }, data });
  for (const note of notes) await postSystemMessage(conversationId, note);
  await broadcastUpdate(conversationId, await activeUserIds(conversationId));
  return dtoFor(conversationId, userId);
}

export async function addMember(
  userId: string,
  conversationId: string,
  input: AddGroupMemberInput,
): Promise<ConversationDTO> {
  const { conversation, actor, actorName } = await requireGroupMember(conversationId, userId);
  requireManager(actor.role, 'add members');

  if (input.userId === userId) throw badRequest('You are already in this group');
  const target = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, displayName: true, deletedAt: true, bannedAt: true },
  });
  if (!target || target.deletedAt || target.bannedAt) throw notFound('That account does not exist');

  if (conversation.participants.some((row) => row.userId === target.id)) {
    throw conflict('That person is already in this group');
  }
  if (conversation.participants.length >= LIMITS.groupMembersMax) {
    throw badRequest(`A group can hold ${LIMITS.groupMembersMax} members`);
  }

  const block = await findBlockBetween(userId, target.id);
  if (block) {
    throw forbidden(
      block.blockerId === userId
        ? 'Unblock this account before adding them'
        : 'You cannot add this account',
    );
  }

  const now = new Date();
  await prisma.participant.upsert({
    where: { conversationId_userId: { conversationId, userId: target.id } },
    create: {
      conversationId,
      userId: target.id,
      role: 'MEMBER',
      joinedAt: now,
      invitedById: userId,
    },
    update: {
      leftAt: null,
      role: 'MEMBER',
      joinedAt: now,
      mutedUntil: null,
      invitedById: userId,
    },
  });
  await syncMemberCount(conversationId);
  await postSystemMessage(conversationId, `${actorName} added ${target.displayName}`);

  emitConversationToUser(target.id, await dtoFor(conversationId, target.id));
  await broadcastUpdate(
    conversationId,
    conversation.participants.map((row) => row.userId),
  );
  return dtoFor(conversationId, userId);
}

export async function removeMember(
  userId: string,
  conversationId: string,
  targetId: string,
): Promise<ConversationDTO> {
  const { conversation, actor, actorName } = await requireGroupMember(conversationId, userId);
  requireManager(actor.role, 'remove members');

  if (targetId === userId) throw badRequest('Use leave to exit the group');
  const target = conversation.participants.find((row) => row.userId === targetId);
  if (!target) throw notFound('That person is not in this group');
  if (target.role === 'OWNER') throw forbidden('The owner cannot be removed');
  if (actor.role === 'ADMIN' && target.role === 'ADMIN') {
    throw forbidden('Only the owner can remove an admin');
  }

  await prisma.participant.update({
    where: { conversationId_userId: { conversationId, userId: targetId } },
    data: { leftAt: new Date(), role: 'MEMBER' },
  });
  await syncMemberCount(conversationId);
  await postSystemMessage(conversationId, `${actorName} removed ${target.user.displayName}`);
  emitConversationRemoved(targetId, conversationId);
  await removeUserFromConversationRoom(targetId, conversationId);
  await broadcastUpdate(
    conversationId,
    conversation.participants.filter((row) => row.userId !== targetId).map((row) => row.userId),
  );
  return dtoFor(conversationId, userId);
}

export async function setMemberRole(
  userId: string,
  conversationId: string,
  targetId: string,
  input: SetGroupMemberRoleInput,
): Promise<ConversationDTO> {
  const { conversation, actor, actorName } = await requireGroupMember(conversationId, userId);
  if (actor.role !== 'OWNER') throw forbidden('Only the owner can change roles');
  if (targetId === userId) throw badRequest('The owner cannot change their own role');

  const target = conversation.participants.find((row) => row.userId === targetId);
  if (!target) throw notFound('That person is not in this group');
  if (target.role === 'OWNER') throw forbidden('The owner role can only pass on when the owner leaves');

  if (target.role !== input.role) {
    await prisma.participant.update({
      where: { conversationId_userId: { conversationId, userId: targetId } },
      data: { role: input.role },
    });
    await postSystemMessage(
      conversationId,
      input.role === 'ADMIN'
        ? `${actorName} made ${target.user.displayName} an admin`
        : `${actorName} made ${target.user.displayName} a member`,
    );
    await broadcastUpdate(conversationId, await activeUserIds(conversationId));
  }
  return dtoFor(conversationId, userId);
}

function inviteState(
  invite: ConversationInvite,
  blocked: boolean,
  now: Date = new Date(),
): InviteState {
  if (invite.revokedAt) return 'REVOKED';
  if (invite.expiresAt && invite.expiresAt <= now) return 'EXPIRED';
  if (invite.maxUses !== null && invite.uses >= invite.maxUses) return 'FULL';
  if (blocked) return 'BLOCKED';
  return 'VALID';
}

function toInviteDTO(invite: ConversationInvite): InviteDTO {
  return {
    id: invite.id,
    code: invite.code,
    maxUses: invite.maxUses,
    uses: invite.uses,
    expiresAt: invite.expiresAt ? invite.expiresAt.toISOString() : null,
    revokedAt: invite.revokedAt ? invite.revokedAt.toISOString() : null,
    active: inviteState(invite, false) === 'VALID',
    createdAt: invite.createdAt.toISOString(),
  };
}

export async function createInvite(
  userId: string,
  conversationId: string,
  input: CreateInviteInput,
): Promise<InviteDTO> {
  const { actor } = await requireGroupMember(conversationId, userId);
  requireManager(actor.role, 'create invite links');

  const invite = await prisma.conversationInvite.create({
    data: {
      conversationId,
      createdById: userId,
      code: randomBytes(9).toString('base64url'),
      maxUses: input.maxUses ?? null,
      expiresAt: input.expiresInHours
        ? new Date(Date.now() + input.expiresInHours * 60 * 60 * 1000)
        : null,
    },
  });
  return toInviteDTO(invite);
}

export async function listInvites(userId: string, conversationId: string): Promise<InviteDTO[]> {
  const { actor } = await requireGroupMember(conversationId, userId);
  requireManager(actor.role, 'view invite links');
  const rows = await prisma.conversationInvite.findMany({
    where: { conversationId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return rows.map(toInviteDTO);
}

export async function revokeInvite(userId: string, code: string): Promise<InviteDTO> {
  const invite = await prisma.conversationInvite.findUnique({ where: { code } });
  if (!invite) throw notFound('Invite link not found');
  const { actor } = await requireGroupMember(invite.conversationId, userId);
  requireManager(actor.role, 'revoke invite links');
  if (invite.revokedAt) return toInviteDTO(invite);

  const updated = await prisma.conversationInvite.update({
    where: { id: invite.id },
    data: { revokedAt: new Date() },
  });
  return toInviteDTO(updated);
}

async function blockedWithMembers(userId: string, memberIds: string[]): Promise<boolean> {
  if (memberIds.length === 0) return false;
  const block = await prisma.block.findFirst({
    where: {
      OR: [
        { blockerId: userId, blockedId: { in: memberIds } },
        { blockedId: userId, blockerId: { in: memberIds } },
      ],
    },
    select: { id: true },
  });
  return Boolean(block);
}

export async function previewInvite(userId: string, code: string): Promise<InvitePreviewDTO> {
  const invite = await prisma.conversationInvite.findUnique({
    where: { code },
    include: {
      conversation: {
        include: {
          participants: { where: { leftAt: null }, select: { userId: true } },
          avatarAttachment: { select: { thumbnailKey: true } },
        },
      },
    },
  });
  if (!invite || invite.conversation.deletedAt) throw notFound('Invite link not found');

  const members = invite.conversation.participants.map((row) => row.userId);
  const alreadyIn = members.includes(userId);
  const blocked =
    !alreadyIn &&
    (await blockedWithMembers(userId, [...new Set([invite.createdById, ...members])]));
  const state = inviteState(invite, blocked);
  const conversation = invite.conversation;

  return {
    code,
    state,
    conversation:
      state === 'VALID' || state === 'BLOCKED'
        ? {
            title: conversation.title,
            description: conversation.description,
            avatarUrl: conversation.avatarAttachmentId
              ? mediaUrl(
                  conversation.avatarAttachmentId,
                  conversation.avatarAttachment?.thumbnailKey ? 'thumb' : 'full',
                )
              : conversation.avatarUrl,
            memberCount: conversation.memberCount || members.length,
          }
        : null,
  };
}

export async function joinInvite(userId: string, code: string): Promise<ConversationDTO> {
  const invite = await prisma.conversationInvite.findUnique({
    where: { code },
    include: {
      conversation: {
        include: {
          participants: { where: { leftAt: null }, select: { userId: true } },
        },
      },
    },
  });
  if (!invite || invite.conversation.deletedAt) throw notFound('Invite link not found');

  const conversationId = invite.conversationId;
  const members = invite.conversation.participants.map((row) => row.userId);
  if (members.includes(userId)) return dtoFor(conversationId, userId);

  const blocked = await blockedWithMembers(
    userId,
    [...new Set([invite.createdById, ...members])],
  );
  const state = inviteState(invite, blocked);
  if (state === 'REVOKED') throw badRequest('This invite link was revoked');
  if (state === 'EXPIRED') throw badRequest('This invite link has expired');
  if (state === 'FULL') throw badRequest('This invite link has reached its use limit');
  if (state === 'BLOCKED') throw forbidden('You cannot join this group');

  if (members.length >= LIMITS.groupMembersMax) {
    throw badRequest(`A group can hold ${LIMITS.groupMembersMax} members`);
  }

  const joiner = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, displayName: true, deletedAt: true, bannedAt: true },
  });
  if (!joiner || joiner.deletedAt || joiner.bannedAt) throw forbidden('You cannot join this group');

  const now = new Date();
  const consumed = await prisma.conversationInvite.updateMany({
    where: {
      id: invite.id,
      revokedAt: null,
      AND: [
        { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        { OR: [{ maxUses: null }, { uses: { lt: prisma.conversationInvite.fields.maxUses } }] },
      ],
    },
    data: { uses: { increment: 1 } },
  });
  if (consumed.count === 0) throw badRequest('This invite link is no longer usable');

  await prisma.participant.upsert({
    where: { conversationId_userId: { conversationId, userId } },
    create: {
      conversationId,
      userId,
      role: 'MEMBER',
      joinedAt: now,
      invitedById: invite.createdById,
    },
    update: {
      leftAt: null,
      role: 'MEMBER',
      joinedAt: now,
      mutedUntil: null,
      invitedById: invite.createdById,
    },
  });
  await syncMemberCount(conversationId);
  await postSystemMessage(conversationId, `${joiner.displayName} joined the group`);
  emitConversationToUser(userId, await dtoFor(conversationId, userId));
  await broadcastUpdate(conversationId, [...members, userId]);
  return dtoFor(conversationId, userId);
}

export async function leave(userId: string, conversationId: string): Promise<{ left: true }> {
  const { conversation, actor, actorName } = await requireGroupMember(conversationId, userId);
  const others = conversation.participants.filter((row) => row.userId !== userId);

  let successor: (typeof conversation.participants)[number] | null = null;
  if (actor.role === 'OWNER' && others.length > 0) {
    // Longest-standing admin wins; with no admin, the longest-standing member.
    // `participants` is already ordered by joinedAt ascending.
    successor = others.find((row) => row.role === 'ADMIN') ?? others[0] ?? null;
  }

  await prisma.participant.update({
    where: { conversationId_userId: { conversationId, userId } },
    data: { leftAt: new Date(), role: 'MEMBER' },
  });

  if (successor) {
    await prisma.participant.update({
      where: { conversationId_userId: { conversationId, userId: successor.userId } },
      data: { role: 'OWNER' },
    });
    await syncMemberCount(conversationId);
    await postSystemMessage(conversationId, `${actorName} left the group`);
    await postSystemMessage(
      conversationId,
      `${successor.user.displayName} is now the owner`,
    );
  } else if (others.length === 0) {
    await prisma.conversation.update({
      where: { id: conversationId },
      data: { deletedAt: new Date(), memberCount: 0 },
    });
  } else {
    await syncMemberCount(conversationId);
    await postSystemMessage(conversationId, `${actorName} left the group`);
  }

  emitConversationRemoved(userId, conversationId);
  await removeUserFromConversationRoom(userId, conversationId);
  if (others.length > 0) {
    await broadcastUpdate(
      conversationId,
      others.map((row) => row.userId),
    );
  }
  return { left: true };
}

export async function mute(
  userId: string,
  conversationId: string,
  input: MuteConversationInput,
): Promise<ConversationDTO> {
  const conversation = await loadConversation(conversationId);
  actorIn(conversation, userId);

  const mutedUntil = input.duration
    ? new Date(Date.now() + MUTE_DURATIONS[input.duration])
    : null;
  await prisma.participant.update({
    where: { conversationId_userId: { conversationId, userId } },
    data: { mutedUntil },
  });
  const dto = await dtoFor(conversationId, userId);
  emitConversationUpdate(userId, dto);
  return dto;
}

/** Used by tests and callers that need a stable system-message client id. */
export const systemClientId = () => `system:${randomUUID()}`;
