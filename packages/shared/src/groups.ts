import { z } from 'zod';
import { LIMITS } from './constants';

export type ParticipantRole = 'OWNER' | 'ADMIN' | 'MEMBER';

export type InviteState = 'VALID' | 'EXPIRED' | 'REVOKED' | 'FULL' | 'BLOCKED';

/** One chat invite link; `active` is false once revoked, expired or used up. */
export interface InviteDTO {
  id: string;
  code: string;
  maxUses: number | null;
  uses: number;
  expiresAt: string | null;
  revokedAt: string | null;
  active: boolean;
  createdAt: string;
}

/** What the join confirm screen needs before a user commits to joining. */
export interface InvitePreviewDTO {
  code: string;
  state: InviteState;
  conversation: {
    title: string | null;
    avatarUrl: string | null;
    description: string | null;
    memberCount: number;
  } | null;
}

export const MUTE_DURATIONS = {
  '1h': 60 * 60 * 1000,
  '8h': 8 * 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
  '1w': 7 * 24 * 60 * 60 * 1000,
} as const;

export type MuteDuration = keyof typeof MUTE_DURATIONS;

/** `PATCH /v1/conversations/:id` — change one or more group info fields. */
export const updateGroupSchema = z
  .object({
    title: z.string().trim().min(1).max(LIMITS.groupTitleMax).optional(),
    description: z.string().trim().max(LIMITS.groupDescriptionMax).nullable().optional(),
    avatarAttachmentId: z.string().min(1).nullable().optional(),
  })
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), {
    message: 'Nothing to change',
  });

export type UpdateGroupInput = z.infer<typeof updateGroupSchema>;

export const addGroupMemberSchema = z.object({
  userId: z.string().min(1),
});

export type AddGroupMemberInput = z.infer<typeof addGroupMemberSchema>;

export const setGroupMemberRoleSchema = z.object({
  role: z.enum(['ADMIN', 'MEMBER']),
});

export type SetGroupMemberRoleInput = z.infer<typeof setGroupMemberRoleSchema>;

export const createInviteSchema = z.object({
  expiresInHours: z.number().int().min(1).max(720).nullable().optional(),
  maxUses: z.number().int().min(1).max(500).nullable().optional(),
});

export type CreateInviteInput = z.infer<typeof createInviteSchema>;

export const muteConversationSchema = z.object({
  duration: z.enum(['1h', '8h', '1d', '1w']).nullable(),
});

export type MuteConversationInput = z.infer<typeof muteConversationSchema>;

/** `POST /v1/conversations/:id/pin` — true pins for this account, false unpins. */
export const pinConversationSchema = z.object({
  pinned: z.boolean(),
});

export type PinConversationInput = z.infer<typeof pinConversationSchema>;

/** `POST /v1/conversations/:id/archive` — true hides it from this account's list. */
export const archiveConversationSchema = z.object({
  archived: z.boolean(),
});

export type ArchiveConversationInput = z.infer<typeof archiveConversationSchema>;

/** `POST /v1/conversations/:id/unread` — true marks the chat unread again. */
export const conversationUnreadSchema = z.object({
  unread: z.boolean(),
});

export type ConversationUnreadInput = z.infer<typeof conversationUnreadSchema>;
