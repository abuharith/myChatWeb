import { z } from 'zod';
import { LIMITS } from './constants';

/**
 * Phase 5 calls contract, shared by the server, the signaling namespace and the
 * web client. 1-to-1 calls are P2P WebRTC (`transport: 'P2P'`, no `sfuRoom`);
 * group calls use LiveKit (`transport: 'SFU'`).
 */
export type CallKind = 'AUDIO' | 'VIDEO';
export type CallScope = 'DIRECT' | 'GROUP';
export type CallStatus =
  'RINGING' | 'ACTIVE' | 'ENDED' | 'MISSED' | 'DECLINED' | 'BUSY' | 'FAILED';
export type CallEndReason =
  | 'HANGUP'
  | 'DECLINED'
  | 'MISSED'
  | 'BUSY'
  | 'CANCELED'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'KICKED'
  | 'ERROR';
export type CallParticipantState =
  'INVITED' | 'RINGING' | 'JOINED' | 'LEFT' | 'DECLINED' | 'MISSED' | 'DISCONNECTED';
export type ConnectionQuality = 'EXCELLENT' | 'GOOD' | 'FAIR' | 'POOR' | 'UNKNOWN';
export type CallTransport = 'P2P' | 'SFU';

/** Call context carried by a CALL timeline message. */
export interface CallMessageSummary {
  id: string;
  kind: CallKind;
  status: CallStatus;
  endReason: CallEndReason | null;
  durationSeconds: number | null;
}

export interface CallParticipantDTO {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  state: CallParticipantState;
  isMuted: boolean;
  cameraOn: boolean;
  screenSharing: boolean;
  handRaisedAt: string | null;
  connectionQuality: ConnectionQuality;
  joinedAt: string | null;
  leftAt: string | null;
  durationSeconds: number | null;
}

export interface CallDTO {
  id: string;
  conversationId: string;
  kind: CallKind;
  scope: CallScope;
  status: CallStatus;
  endReason: CallEndReason | null;
  /** Derived from `scope`: groups go through LiveKit, direct calls stay P2P. */
  transport: CallTransport;
  initiatorId: string;
  participants: CallParticipantDTO[];
  startedAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  ringExpiresAt: string | null;
}

/** `GET /v1/conversations/:id/active-call` — a group call a member can join. */
export interface ActiveCallDTO {
  call: CallDTO | null;
}

/** LiveKit join credentials for group calls. */
export interface CallTokenDTO {
  callId: string;
  room: string;
  url: string;
  token: string;
  expiresAt: string;
}

/** Short-lived coturn credentials (static-auth-secret scheme). */
export interface TurnCredentialsDTO {
  urls: string[];
  username: string;
  credential: string;
  ttlSeconds: number;
  expiresAt: string;
}

/** `GET /v1/calls/:id` — state plus the ICE credentials for this caller. */
export interface CallCredentialsDTO {
  call: CallDTO;
  turn: TurnCredentialsDTO | null;
}

export interface CallHistoryPage {
  calls: CallDTO[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface RtcIceCandidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

/** Server → client relay of one peer's SDP or ICE candidate. */
export interface RtcSignalEvent {
  callId: string;
  fromUserId: string;
  kind: 'offer' | 'answer' | 'ice';
  sdp?: string;
  candidate?: RtcIceCandidate;
}

export const callKindSchema = z.enum(['AUDIO', 'VIDEO']);

export const createCallSchema = z.object({
  conversationId: z.string().min(1),
  kind: callKindSchema.default('AUDIO'),
});

export const callParamsSchema = z.object({
  id: z.string().min(1),
});

export const callActionSchema = z.object({
  callId: z.string().min(1),
});

const callTargetSchema = z.object({
  callId: z.string().min(1),
  toUserId: z.string().min(1),
});

export const rtcSignalSchema = z.discriminatedUnion('kind', [
  callTargetSchema.extend({ kind: z.literal('offer'), sdp: z.string().min(1) }),
  callTargetSchema.extend({ kind: z.literal('answer'), sdp: z.string().min(1) }),
  callTargetSchema.extend({
    kind: z.literal('ice'),
    candidate: z.object({
      candidate: z.string().min(1),
      sdpMid: z.string().nullish(),
      sdpMLineIndex: z.number().int().nullish(),
      usernameFragment: z.string().nullish(),
    }),
  }),
]);

export const callMediaSchema = z
  .object({
    callId: z.string().min(1),
    muted: z.boolean().optional(),
    cameraOn: z.boolean().optional(),
    screenSharing: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.muted !== undefined ||
      value.cameraOn !== undefined ||
      value.screenSharing !== undefined,
    { message: 'No media state to update' },
  );

export const callHandSchema = z.object({
  callId: z.string().min(1),
  raised: z.boolean(),
});

export const callReactionSchema = z.object({
  callId: z.string().min(1),
  emoji: z.string().trim().min(1).max(32),
});

export const callQualitySchema = z.object({
  callId: z.string().min(1),
  rtt: z.number().finite().min(0).max(60_000),
  loss: z.number().finite().min(0).max(1),
  level: z.enum(['EXCELLENT', 'GOOD', 'FAIR', 'POOR', 'UNKNOWN']),
});

export const callHistoryQuerySchema = z.object({
  before: z.coerce.string().optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(LIMITS.pageSizeMax)
    .default(LIMITS.pageSizeDefault),
});

export type CreateCallInput = z.infer<typeof createCallSchema>;
export type CallActionInput = z.infer<typeof callActionSchema>;
export type RtcSignalInput = z.infer<typeof rtcSignalSchema>;
export type CallMediaInput = z.infer<typeof callMediaSchema>;
export type CallHandInput = z.infer<typeof callHandSchema>;
export type CallReactionInput = z.infer<typeof callReactionSchema>;
export type CallQualityInput = z.infer<typeof callQualitySchema>;
export type CallHistoryQuery = z.infer<typeof callHistoryQuerySchema>;
