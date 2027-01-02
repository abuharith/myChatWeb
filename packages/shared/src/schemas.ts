import { z } from 'zod';
import { LIMITS } from './constants';
import { pushEndpointSchema } from './push';
import { isRecoveryCode, normalizeRecoveryCode } from './recovery';

export const usernameSchema = z
  .string()
  .trim()
  .min(LIMITS.usernameMin)
  .max(LIMITS.usernameMax)
  .regex(/^[a-zA-Z0-9_]+$/, 'Letters, numbers and underscores only');

export const passwordSchema = z
  .string()
  .min(LIMITS.passwordMin, `At least ${LIMITS.passwordMin} characters`)
  .max(LIMITS.passwordMax);

// A sign-in can name the this browser's push endpoint. If that endpoint still
// belongs to another account, the old row is removed so one device never gets
// two accounts' notifications.
export const registerSchema = z.object({
  username: usernameSchema,
  displayName: z.string().trim().min(1).max(LIMITS.displayNameMax),
  email: z.string().trim().toLowerCase().email().max(254),
  password: passwordSchema,
  /** Admin-made code; needed while the server is invite-only and has an admin. */
  inviteCode: z.string().trim().min(1).max(64).optional(),
  pushEndpoint: pushEndpointSchema.optional(),
});

export const loginSchema = z.object({
  identifier: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(LIMITS.passwordMax),
  pushEndpoint: pushEndpointSchema.optional(),
});

/** The code a person saved at sign-up; dashes and case are forgiven. */
export const recoveryCodeSchema = z
  .string()
  .trim()
  .min(1, 'Enter your recovery code')
  .max(64)
  .transform(normalizeRecoveryCode)
  .refine(isRecoveryCode, 'A recovery code has 16 letters and numbers');

/** `POST /v1/auth/reset-password` — a new password bought with the saved code. */
export const resetPasswordSchema = z.object({
  identifier: z.string().trim().min(3).max(254),
  recoveryCode: recoveryCodeSchema,
  newPassword: passwordSchema,
  pushEndpoint: pushEndpointSchema.optional(),
});

export const sendMessageSchema = z
  .object({
    conversationId: z.string().min(1),
    clientId: z.string().uuid(),
    type: z.enum(['TEXT', 'IMAGE', 'VIDEO', 'AUDIO', 'VOICE', 'FILE']).default('TEXT'),
    body: z.string().trim().max(LIMITS.messageMax).default(''),
    replyToId: z.string().min(1).optional(),
    encrypted: z.boolean().default(false),
    attachmentIds: z.array(z.string().min(1)).max(LIMITS.media.maxAttachments).default([]),
    viewOnce: z.boolean().default(false),
  })
  .superRefine((value, ctx) => {
    if (!value.body && value.attachmentIds.length === 0) {
      ctx.addIssue({ code: 'custom', message: 'A message needs text or an attachment' });
    }
    if (value.viewOnce && value.attachmentIds.length !== 1) {
      ctx.addIssue({ code: 'custom', message: 'View-once messages carry exactly one attachment' });
    }
  });

/** Each kind has its own limit: videos are much larger than images or files. */
const PRESIGN_MAX_BYTES = {
  IMAGE: LIMITS.media.imageMaxBytes,
  VIDEO: LIMITS.media.videoMaxBytes,
  AUDIO: LIMITS.media.audioMaxBytes,
  VOICE: LIMITS.media.voiceMaxBytes,
  FILE: LIMITS.media.fileMaxBytes,
} as const;

export const presignUploadSchema = z
  .object({
    kind: z.enum(['IMAGE', 'VIDEO', 'AUDIO', 'VOICE', 'FILE']),
    mimeType: z.string().trim().min(3).max(128),
    sizeBytes: z.number().int().positive(),
    durationMs: z.number().int().min(0).max(3_600_000).optional(),
    waveform: z.array(z.number().min(0).max(1)).max(LIMITS.media.waveformMaxPeaks).optional(),
  })
  .superRefine((value, ctx) => {
    const maxBytes = PRESIGN_MAX_BYTES[value.kind];
    if (value.sizeBytes > maxBytes) {
      ctx.addIssue({
        code: 'custom',
        path: ['sizeBytes'],
        message: `That file is larger than the ${Math.round(maxBytes / (1024 * 1024))} MB limit`,
      });
    }
  });

export type PresignUploadInput = z.infer<typeof presignUploadSchema>;

export const completeUploadSchema = z.object({
  durationMs: z.number().int().min(0).max(3_600_000).optional(),
  waveform: z.array(z.number().min(0).max(1)).max(LIMITS.media.waveformMaxPeaks).optional(),
});

export type SendMessageInput = z.infer<typeof sendMessageSchema>;

/** Target chats for a forward: 1 to 10, each chat only once. */
export const forwardMessageSchema = z.object({
  conversationIds: z
    .array(z.string().min(1))
    .min(1, 'Choose at least one chat')
    .max(10, 'Choose at most 10 chats')
    .refine((ids) => new Set(ids).size === ids.length, 'Choose each chat once'),
});

export type ForwardMessageInput = z.infer<typeof forwardMessageSchema>;

/** Socket payload for `message:forward`: the source message plus the target chats. */
export const messageForwardSchema = z.object({
  messageId: z.string().min(1),
  conversationIds: forwardMessageSchema.shape.conversationIds,
});

export type MessageForwardInput = z.infer<typeof messageForwardSchema>;

/** The new text of an edited message: trimmed, not blank, within the send limit. */
export const editMessageSchema = z.object({
  body: z.string().trim().min(1, 'Write the new text').max(LIMITS.messageMax),
});

export type EditMessageInput = z.infer<typeof editMessageSchema>;

/** Socket payload for `message:edit`: the target message plus the new text. */
export const messageEditSchema = z.object({
  messageId: z.string().min(1),
  body: editMessageSchema.shape.body,
});

export type MessageEditInput = z.infer<typeof messageEditSchema>;

/** REST body for `POST /v1/messages/:id/pin`: true pins, false unpins. */
export const pinMessageSchema = z.object({
  pinned: z.boolean(),
});

export type PinMessageInput = z.infer<typeof pinMessageSchema>;

/** Socket payload for `message:pin`: the target message and the wanted state. */
export const messagePinSchema = z.object({
  messageId: z.string().min(1),
  pinned: z.boolean(),
});

export type MessagePinInput = z.infer<typeof messagePinSchema>;

/** REST body for `POST /v1/messages/:id/star`: true stars, false unstars. */
export const starMessageSchema = z.object({
  starred: z.boolean(),
});

export type StarMessageInput = z.infer<typeof starMessageSchema>;

/** `GET /v1/messages/starred` — cursor pages of this account's stars. */
export const starredQuerySchema = z.object({
  cursor: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(LIMITS.pageSizeMax).default(20),
});

export type StarredQuery = z.infer<typeof starredQuerySchema>;

/** `me` hides the message for the caller; `everyone` tombstones it for the chat. */
export const deleteMessageSchema = z.object({
  scope: z.enum(['me', 'everyone']).default('me'),
});

export type DeleteMessageInput = z.infer<typeof deleteMessageSchema>;

/** The fixed reaction palette; the server rejects any other emoji. */
export const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '🎉', '🙏'] as const;

export const reactionEmojiSchema = z.enum(REACTION_EMOJIS);

export const reactionToggleSchema = z.object({
  messageId: z.string().min(1),
  emoji: reactionEmojiSchema,
});

export type ReactionToggleInput = z.infer<typeof reactionToggleSchema>;

export const receiptSchema = z.object({
  conversationId: z.string().min(1),
  messageIds: z.array(z.string().min(1)).min(1).max(100),
});

export const typingSchema = z.object({
  conversationId: z.string().min(1),
});

export const conversationParamsSchema = z.object({
  id: z.string().min(1),
});

export const messageQuerySchema = z
  .object({
    /** Exclusive sequence cursor: the page of messages older than it. */
    before: z.coerce.string().regex(/^\d+$/, 'Invalid message cursor').optional(),
    /** Exclusive sequence cursor: the page of messages newer than it. */
    after: z.coerce.string().regex(/^\d+$/, 'Invalid message cursor').optional(),
    limit: z.coerce.number().int().min(1).max(LIMITS.pageSizeMax).default(LIMITS.pageSizeDefault),
  })
  .refine((value) => !(value.before && value.after), {
    message: 'Use either before or after, not both',
    path: ['before'],
  });

/** `GET /v1/messages/search` — full-text search across the caller's chats. */
export const messageSearchQuerySchema = z.object({
  q: z.string().trim().min(2, 'Search for at least two characters').max(200),
  /** Narrows the search to one conversation the caller is part of. */
  conversationId: z.string().min(1).optional(),
  /** Opaque `rank:seq` cursor from the previous page. */
  cursor: z.string().max(96).optional(),
  limit: z.coerce.number().int().min(1).max(LIMITS.pageSizeMax).default(20),
});

export type MessageSearchQuery = z.infer<typeof messageSearchQuerySchema>;

export const createDirectSchema = z.object({
  type: z.literal('DIRECT').default('DIRECT'),
  participantId: z.string().min(1),
});

export const createGroupSchema = z.object({
  type: z.literal('GROUP'),
  title: z.string().trim().min(1).max(LIMITS.groupTitleMax),
  memberIds: z.array(z.string().min(1)).min(1).max(49),
});

export const createConversationSchema = z.discriminatedUnion('type', [
  createDirectSchema,
  createGroupSchema,
]);

export const presenceSetSchema = z.object({
  status: z.enum(['ONLINE', 'AWAY', 'DND']),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type CreateConversationInput = z.infer<typeof createConversationSchema>;
