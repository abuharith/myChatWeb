import { createHmac, randomUUID } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { AccessToken } from 'livekit-server-sdk';
import type {
  CallCredentialsDTO,
  CallDTO,
  CallHistoryPage,
  CallHistoryQuery,
  CallMediaInput,
  CallPresenceSnapshot,
  CallQualityInput,
  CallTokenDTO,
  CreateCallInput,
  TurnCredentialsDTO,
} from '@voidlink/shared';
import { env } from '../config/env';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { logger } from '../lib/logger';
import { currentPresenceSeq } from '../lib/presenceSeq';
import { prisma } from '../lib/prisma';
import {
  emitCallEnded,
  emitMessage,
  emitMessageUpdate,
  hasLiveCallSockets,
} from '../lib/realtime';
import * as callsRepo from '../repositories/calls.repo';
import { findBlockBetween } from '../repositories/users.repo';
import { callInclude, toCall, toMessage, type CallRow } from './dto';
import { recordCallNotifications } from './notification.service';

const TERMINAL: ReadonlyArray<string> = ['ENDED', 'MISSED', 'DECLINED', 'BUSY', 'FAILED'];
const LIVE_PARTICIPANT_STATES = ['INVITED', 'RINGING', 'JOINED', 'DISCONNECTED'] as const;
const LIVEKIT_TOKEN_TTL_SECONDS = 3600;

function isTerminal(status: string): boolean {
  return TERMINAL.includes(status);
}

async function loadConversation(conversationId: string) {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: { participants: { where: { leftAt: null }, select: { userId: true } } },
  });
  if (!conversation || conversation.deletedAt) throw notFound('Conversation not found');
  return conversation;
}

/** Outsiders get 404 so a call id cannot be probed across conversations. */
async function loadCallForUser(callId: string, userId: string) {
  const call = await callsRepo.findById(callId);
  if (!call) throw notFound('Call not found');
  const participant = call.participants.find((row) => row.userId === userId);
  if (!participant) throw notFound('Call not found');
  return { call, participant };
}

/**
 * The CALL message in the timeline mirrors its call's status, so every status
 * change republishes the stored message to the conversation.
 */
async function announceCallMessage(callId: string): Promise<void> {
  try {
    const message = await callsRepo.findMessageByCallId(callId);
    if (message) {
      emitMessageUpdate(toMessage(message, message.senderId ?? ''), {
        group: message.conversation.type === 'GROUP',
      });
    }
  } catch (error) {
    logger.warn('call message update failed', {
      callId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function close(
  callId: string,
  status: 'ENDED' | 'MISSED' | 'DECLINED' | 'BUSY' | 'FAILED',
  reason:
    | 'HANGUP'
    | 'DECLINED'
    | 'MISSED'
    | 'BUSY'
    | 'CANCELED'
    | 'TIMEOUT'
    | 'NETWORK'
    | 'KICKED'
    | 'ERROR',
  endedById: string | null,
  now: Date = new Date(),
): Promise<CallRow> {
  const call = await callsRepo.findById(callId);
  if (!call) throw notFound('Call not found');
  if (isTerminal(call.status)) return call;

  const duration = call.answeredAt
    ? Math.max(0, Math.round((now.getTime() - call.answeredAt.getTime()) / 1000))
    : null;

  const [, updated] = await prisma.$transaction([
    prisma.callParticipant.updateMany({
      where: { callId, state: { in: [...LIVE_PARTICIPANT_STATES] } },
      data: { state: 'LEFT', leftAt: now, durationSeconds: duration },
    }),
    prisma.call.update({
      where: { id: callId },
      data: {
        status,
        endReason: reason,
        endedAt: now,
        durationSeconds: duration,
        endedById,
      },
      include: callInclude,
    }),
  ]);

  await announceCallMessage(callId);
  // A miss or a refusal is what the Calls badge reports; a normal hang-up is not.
  try {
    await recordCallNotifications(toCall(updated));
  } catch (error) {
    logger.warn('call notification failed', {
      callId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return updated;
}

export async function create(userId: string, input: CreateCallInput): Promise<CallDTO> {
  const conversation = await loadConversation(input.conversationId);
  if (!conversation.participants.some((row) => row.userId === userId)) {
    throw forbidden('You are not part of this conversation');
  }

  const others = conversation.participants
    .map((row) => row.userId)
    .filter((id) => id !== userId);
  if (others.length === 0)
    throw badRequest('There is nobody else in this conversation to call');

  let calleeIds = others;
  if (conversation.type === 'DIRECT') {
    const callee = await prisma.user.findUnique({
      where: { id: others[0]! },
      include: { settings: true },
    });
    if (!callee || callee.deletedAt || callee.bannedAt) {
      throw notFound('That account is unavailable');
    }

    const blocked = await prisma.block.findFirst({
      where: {
        OR: [
          { blockerId: userId, blockedId: callee.id },
          { blockerId: callee.id, blockedId: userId },
        ],
      },
      select: { id: true },
    });
    if (blocked) throw forbidden('You cannot call this account');

    // CONTACTS is always satisfied here: the caller already shares this
    // conversation with the callee. Only an explicit NOBODY refuses.
    if (callee.settings?.whoCanCall === 'NOBODY') {
      throw forbidden('This account does not accept calls');
    }
  } else {
    // A shared group call does not ring or invite an account that is blocked
    // with the caller in either direction.
    const blocks = await prisma.block.findMany({
      where: {
        OR: [
          { blockerId: userId, blockedId: { in: others } },
          { blockedId: userId, blockerId: { in: others } },
        ],
      },
      select: { blockerId: true, blockedId: true },
    });
    const blockedIds = new Set(
      blocks.map((row) => (row.blockerId === userId ? row.blockedId : row.blockerId)),
    );
    calleeIds = others.filter((id) => !blockedIds.has(id));
    if (calleeIds.length === 0) {
      throw badRequest('There is nobody else in this conversation to call');
    }
  }
  if (calleeIds.length + 1 > env.MAX_CALL_PARTICIPANTS) {
    throw badRequest(`A call can include at most ${env.MAX_CALL_PARTICIPANTS} people`);
  }

  const live = await callsRepo.findLive(conversation.id);
  if (live) throw conflict('A call is already in progress in this conversation');

  const id = randomUUID();
  const scope = conversation.type === 'DIRECT' ? 'DIRECT' : 'GROUP';
  try {
    const { call, message } = await callsRepo.create({
      id,
      conversationId: conversation.id,
      initiatorId: userId,
      kind: input.kind,
      scope,
      sfuRoom: scope === 'GROUP' ? `call:${id}` : null,
      ringExpiresAt: new Date(Date.now() + env.CALL_RING_TIMEOUT_SECONDS * 1000),
      calleeIds,
    });
    // The CALL row is part of the chat timeline; announce it like any message.
    emitMessage(conversation.id, toMessage(message, userId), {
      group: conversation.type === 'GROUP',
    });
    return toCall(call);
  } catch (error) {
    // calls_conversation_live_key: a concurrent create won the race after the
    // findLive check above, and this transaction rolled back cleanly.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw conflict('A call is already in progress in this conversation');
    }
    throw error;
  }
}

export async function accept(userId: string, callId: string): Promise<CallDTO> {
  const { call, participant } = await loadCallForUser(callId, userId);
  if (isTerminal(call.status)) throw conflict('This call has already ended');
  if (participant.state === 'JOINED') return toCall(call);

  // A block set while a direct call is ringing refuses the answer and closes it.
  if (call.scope === 'DIRECT' && call.initiatorId !== userId) {
    const block = await findBlockBetween(call.initiatorId, userId);
    if (block) {
      await close(callId, 'DECLINED', 'DECLINED', userId);
      throw forbidden('You cannot answer this call');
    }
  }

  // A group call is a shared room: a member may join it while it runs, whatever
  // an earlier invitation, decline or leave did. A direct call only has the
  // invite handshake its two peers negotiate.
  const invited = participant.state === 'RINGING' || participant.state === 'INVITED';
  const lateJoin = call.scope === 'GROUP' && call.status === 'ACTIVE';
  if (!invited && !lateJoin) {
    throw conflict('You can no longer join this call');
  }

  if (call.status === 'RINGING' && call.ringExpiresAt && call.ringExpiresAt <= new Date()) {
    await close(callId, 'MISSED', 'TIMEOUT', null);
    throw conflict('This call has expired');
  }

  const now = new Date();
  await prisma.callParticipant.update({
    where: { callId_userId: { callId, userId } },
    data: { state: 'JOINED', joinedAt: now },
  });
  if (call.status === 'RINGING') {
    await prisma.call.update({
      where: { id: callId },
      data: { status: 'ACTIVE', answeredAt: now },
    });
    await announceCallMessage(callId);
  }

  return toCall((await callsRepo.findById(callId)) ?? call);
}

async function reject(
  userId: string,
  callId: string,
  reason: 'DECLINED' | 'BUSY',
): Promise<CallDTO> {
  const { call, participant } = await loadCallForUser(callId, userId);
  if (isTerminal(call.status)) return toCall(call);
  if (participant.userId === call.initiatorId) {
    throw badRequest('Use end or leave to cancel your own call');
  }

  const now = new Date();
  if (participant.state !== 'DECLINED') {
    await prisma.callParticipant.update({
      where: { callId_userId: { callId, userId } },
      data: { state: 'DECLINED', leftAt: now },
    });
  }

  const refreshed = await callsRepo.findById(callId);
  if (!refreshed) throw notFound('Call not found');
  const othersLive = refreshed.participants.some(
    (row) =>
      row.userId !== userId &&
      (LIVE_PARTICIPANT_STATES as readonly string[]).includes(row.state),
  );

  // A 1-to-1 call has nobody left once the callee refuses.
  if (refreshed.status === 'RINGING' && (refreshed.scope === 'DIRECT' || !othersLive)) {
    return toCall(await close(callId, reason, reason, userId, now));
  }
  return toCall(refreshed);
}

export function decline(userId: string, callId: string): Promise<CallDTO> {
  return reject(userId, callId, 'DECLINED');
}

export async function busy(userId: string, callId: string): Promise<CallDTO> {
  const { call, participant } = await loadCallForUser(callId, userId);
  if (isTerminal(call.status)) return toCall(call);

  // Every tab of the callee rings, so the one that answered owns the call. A
  // busy from another tab of the same joined participant must not end it.
  if (participant.state === 'JOINED') return toCall(call);

  return reject(userId, callId, 'BUSY');
}

export async function end(userId: string, callId: string): Promise<CallDTO> {
  const { call } = await loadCallForUser(callId, userId);
  if (isTerminal(call.status)) return toCall(call);

  // The caller withdrawing before anyone answered is a missed call for the callee.
  if (call.status === 'RINGING' && call.initiatorId === userId) {
    return toCall(await close(callId, 'MISSED', 'CANCELED', userId));
  }
  return toCall(await close(callId, 'ENDED', 'HANGUP', userId));
}

/** One participant hangs up without ending the call for everyone else. */
export async function leave(userId: string, callId: string): Promise<CallDTO> {
  const { call } = await loadCallForUser(callId, userId);
  if (isTerminal(call.status)) return toCall(call);

  const now = new Date();
  const duration = call.answeredAt
    ? Math.max(0, Math.round((now.getTime() - call.answeredAt.getTime()) / 1000))
    : null;

  await prisma.callParticipant.update({
    where: { callId_userId: { callId, userId } },
    data: { state: 'LEFT', leftAt: now, durationSeconds: duration },
  });

  // A 1-to-1 call cannot continue with one side; a group only ends when nobody
  // else is still connected or invited.
  const remaining =
    call.scope === 'DIRECT'
      ? 0
      : await prisma.callParticipant.count({
          where: {
            callId,
            userId: { not: userId },
            state: { in: [...LIVE_PARTICIPANT_STATES] },
          },
        });

  if (remaining === 0) {
    // Cancelling before anyone answered is a missed call, not a conversation.
    return toCall(
      call.status === 'RINGING'
        ? await close(callId, 'MISSED', 'CANCELED', userId, now)
        : await close(callId, 'ENDED', 'HANGUP', userId, now),
    );
  }

  return toCall((await callsRepo.findById(callId)) ?? call);
}

/**
 * Every group call this account can join right now. The signaling namespace
 * pushes changes from here so any tab can offer a Join without polling.
 */
export async function joinableGroupCalls(userId: string): Promise<CallDTO[]> {
  const rows = await prisma.call.findMany({
    where: {
      scope: 'GROUP',
      status: 'ACTIVE',
      participants: { some: { userId } },
    },
    include: callInclude,
  });
  return rows.map(toCall);
}

/**
 * What a freshly connected tab can join, plus the sequence each conversation
 * was answered at. The clock is read before the queries: a call announced while
 * they run takes a higher value, so the client keeps that event and this
 * snapshot cannot drop a call that started after it was asked for.
 */
export async function presenceSnapshot(userId: string): Promise<CallPresenceSnapshot> {
  const stamp = await currentPresenceSeq();
  const [memberships, calls] = await Promise.all([
    prisma.participant.findMany({
      where: { userId, leftAt: null },
      select: { conversationId: true },
    }),
    joinableGroupCalls(userId),
  ]);

  const seqs: Record<string, number> = {};
  for (const row of memberships) seqs[row.conversationId] = stamp;
  // A call is only joinable while its caller is a member, but stamping its
  // conversation either way keeps the answer authoritative for it.
  for (const call of calls) seqs[call.conversationId] = stamp;
  return { calls, seqs };
}

export async function get(userId: string, callId: string): Promise<CallCredentialsDTO> {
  const { call } = await loadCallForUser(callId, userId);
  return { call: toCall(call), turn: turnCredentials(userId) };
}

export async function history(
  userId: string,
  query: CallHistoryQuery,
): Promise<CallHistoryPage> {
  const { rows, hasMore } = await callsRepo.listForUser(userId, query);
  const calls = rows.map(toCall);
  return {
    calls,
    hasMore,
    nextCursor: hasMore && calls.length > 0 ? calls[calls.length - 1]!.id : null,
  };
}

/**
 * Short-lived coturn credentials (static-auth-secret scheme): the username
 * carries the expiry and the credential is an HMAC of it, so coturn can verify
 * a credential without the app calling out to it.
 */
export function turnCredentials(userId: string): TurnCredentialsDTO | null {
  if (!env.TURN_URL || !env.TURN_SECRET) return null;

  const urls = [...env.TURN_URL.split(','), ...env.STUN_URLS.split(',')]
    .map((url) => url.trim())
    .filter(Boolean);
  const ttlSeconds = env.TURN_CREDENTIAL_TTL;
  const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
  const username = `${expires}:${userId}`;
  const credential = createHmac('sha1', env.TURN_SECRET).update(username).digest('base64');

  return {
    urls,
    username,
    credential,
    ttlSeconds,
    expiresAt: new Date(expires * 1000).toISOString(),
  };
}

export async function issueToken(userId: string, callId: string): Promise<CallTokenDTO> {
  const { call, participant } = await loadCallForUser(callId, userId);
  if (call.scope !== 'GROUP') throw badRequest('Only group calls use a LiveKit token');
  if (isTerminal(call.status)) throw conflict('This call has already ended');
  if (!call.sfuRoom) throw badRequest('This call has no LiveKit room');
  if (!env.LIVEKIT_URL || !env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET) {
    throw badRequest('Group calls are not configured on this server');
  }

  const access = new AccessToken(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET, {
    identity: userId,
    name: participant.user.displayName,
    ttl: LIVEKIT_TOKEN_TTL_SECONDS,
  });
  access.addGrant({
    roomJoin: true,
    room: call.sfuRoom,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  });
  const token = await access.toJwt();

  return {
    callId: call.id,
    room: call.sfuRoom,
    url: env.LIVEKIT_URL,
    token,
    expiresAt: new Date(Date.now() + LIVEKIT_TOKEN_TTL_SECONDS * 1000).toISOString(),
  };
}

/** Mute/camera/screen state changes are persisted and fanned out to the call. */
export async function setMedia(userId: string, input: CallMediaInput): Promise<CallDTO> {
  const { call, participant } = await loadCallForUser(input.callId, userId);
  if (isTerminal(call.status)) throw conflict('This call has already ended');
  if (participant.state !== 'JOINED')
    throw conflict('Join the call before changing media state');

  await prisma.callParticipant.update({
    where: { callId_userId: { callId: input.callId, userId } },
    data: {
      ...(input.muted !== undefined ? { isMuted: input.muted } : {}),
      ...(input.cameraOn !== undefined ? { cameraOn: input.cameraOn } : {}),
      ...(input.screenSharing !== undefined ? { screenSharing: input.screenSharing } : {}),
    },
  });

  const refreshed = await callsRepo.findById(input.callId);
  if (!refreshed) throw notFound('Call not found');
  return toCall(refreshed);
}

/** Stores the latest reported connection quality for a participant. */
export async function setQuality(
  userId: string,
  input: CallQualityInput,
): Promise<CallDTO> {
  const { call, participant } = await loadCallForUser(input.callId, userId);
  if (isTerminal(call.status)) throw conflict('This call has already ended');
  if (participant.state !== 'JOINED')
    throw conflict('Join the call before reporting quality');

  await prisma.callParticipant.update({
    where: { callId_userId: { callId: input.callId, userId } },
    data: { connectionQuality: input.level },
  });

  const refreshed = await callsRepo.findById(input.callId);
  if (!refreshed) throw notFound('Call not found');
  return toCall(refreshed);
}

/**
 * SDP/ICE may only travel between two live participants of the same call, so a
 * call id alone cannot be used to signal a stranger.
 */
export async function assertRelayAllowed(
  userId: string,
  callId: string,
  toUserId: string,
): Promise<void> {
  const { call } = await loadCallForUser(callId, userId);
  if (isTerminal(call.status)) throw conflict('This call has already ended');
  if (toUserId === userId) throw badRequest('You cannot signal yourself');

  const target = call.participants.find((row) => row.userId === toUserId);
  if (!target || ['LEFT', 'DECLINED', 'MISSED'].includes(target.state)) {
    throw notFound('Call not found');
  }
}

/**
 * Marks calls whose ring window elapsed without an answer and announces them, so
 * the caller's overlay closes instead of ringing forever.
 */
export async function sweepRingingCalls(now: Date = new Date()): Promise<CallDTO[]> {
  const expired = await prisma.call.findMany({
    where: { status: 'RINGING', ringExpiresAt: { lte: now } },
    select: { id: true },
  });
  if (expired.length === 0) return [];

  const ids = expired.map((row) => row.id);
  await prisma.$transaction([
    prisma.call.updateMany({
      where: { id: { in: ids }, status: 'RINGING' },
      data: { status: 'MISSED', endReason: 'TIMEOUT', endedAt: now },
    }),
    prisma.callParticipant.updateMany({
      where: { callId: { in: ids }, state: { in: ['INVITED', 'RINGING'] } },
      data: { state: 'MISSED', leftAt: now },
    }),
  ]);

  const rows = await prisma.call.findMany({
    where: { id: { in: ids }, status: 'MISSED' },
    include: callInclude,
  });
  const calls = rows.map(toCall);
  for (const call of calls) {
    emitCallEnded(call);
    await announceCallMessage(call.id);
    try {
      await recordCallNotifications(call);
    } catch (error) {
      logger.warn('call notification failed', {
        callId: call.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return calls;
}

const DISCONNECTABLE_STATES = ['INVITED', 'RINGING', 'JOINED'] as const;

/**
 * Records a dropped socket without closing the call: the participant keeps its
 * seat until the grace window runs out, so a refresh or a short outage recovers.
 */
export async function markDisconnected(
  userId: string,
  callId: string,
): Promise<CallDTO | null> {
  const call = await callsRepo.findById(callId);
  if (!call || isTerminal(call.status)) return null;
  const participant = call.participants.find((row) => row.userId === userId);
  if (!participant) return null;
  if (!(DISCONNECTABLE_STATES as readonly string[]).includes(participant.state))
    return null;

  await prisma.callParticipant.update({
    where: { callId_userId: { callId, userId } },
    data: { state: 'DISCONNECTED' },
  });
  const refreshed = await callsRepo.findById(callId);
  return refreshed ? toCall(refreshed) : null;
}

/** Restores a seat when the account reconnects inside the grace window. */
export async function restoreDisconnected(
  userId: string,
  callId: string,
): Promise<CallDTO | null> {
  const call = await callsRepo.findById(callId);
  if (!call || isTerminal(call.status)) return null;
  const participant = call.participants.find((row) => row.userId === userId);
  if (!participant || participant.state !== 'DISCONNECTED') return null;

  // A callee who never answered goes back to ringing; everyone else was joined.
  const state: 'RINGING' | 'JOINED' =
    call.status === 'RINGING' && call.initiatorId !== userId ? 'RINGING' : 'JOINED';
  await prisma.callParticipant.update({
    where: { callId_userId: { callId, userId } },
    data: { state },
  });
  const refreshed = await callsRepo.findById(callId);
  return refreshed ? toCall(refreshed) : null;
}

/** Restores every live call this account was dropped from; returns their DTOs. */
export async function restoreDisconnectedForUser(userId: string): Promise<CallDTO[]> {
  const rows = await prisma.callParticipant.findMany({
    where: {
      userId,
      state: 'DISCONNECTED',
      call: { status: { in: ['RINGING', 'ACTIVE'] } },
    },
    select: { callId: true },
  });

  const calls: CallDTO[] = [];
  for (const row of rows) {
    const call = await restoreDisconnected(userId, row.callId);
    if (call) calls.push(call);
  }
  return calls;
}

/** Grace elapsed with the seat still dropped: leave, which closes a direct call. */
export async function endIfStillDisconnected(
  userId: string,
  callId: string,
): Promise<CallDTO | null> {
  const call = await callsRepo.findById(callId);
  if (!call || isTerminal(call.status)) return null;
  const participant = call.participants.find((row) => row.userId === userId);
  if (!participant || participant.state !== 'DISCONNECTED') return null;
  return leave(userId, callId);
}

/**
 * A restart drops this process's sockets and in-memory grace timers, so calls
 * it was serving are orphans. Left alone they hold the conversation's live-call
 * slot forever through the partial unique index. A call is only closed when no
 * node holds a socket for it, so a rolling restart leaves healthy calls (and
 * any instance still serving them) untouched.
 */
export async function reapInterruptedCalls(now: Date = new Date()): Promise<number> {
  const rows = await prisma.call.findMany({
    where: { status: { in: ['RINGING', 'ACTIVE'] } },
    include: callInclude,
  });

  let reaped = 0;
  for (const row of rows) {
    const call = toCall(row);
    if (await hasLiveCallSockets(call)) continue;

    await close(
      call.id,
      call.status === 'RINGING' ? 'MISSED' : 'ENDED',
      'NETWORK',
      null,
      now,
    );
    reaped += 1;
  }
  return reaped;
}

let ringTimer: NodeJS.Timeout | null = null;

/** Runs the ring-timeout sweep in the API process; safe to call once at boot. */
export function startCallSweep(): void {
  if (ringTimer) return;
  ringTimer = setInterval(() => {
    void sweepRingingCalls().catch((error) => {
      logger.warn('call ring sweep failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }, 15_000);
  ringTimer.unref();
}
