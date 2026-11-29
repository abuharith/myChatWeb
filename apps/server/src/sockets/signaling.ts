import type { Namespace } from 'socket.io';
import {
  callActionSchema,
  callMediaSchema,
  callQualitySchema,
  createCallSchema,
  rtcSignalSchema,
  type CallAck,
  type CallDTO,
  type RtcSignalEvent,
  type SignalingClientEvents,
  type SignalingServerEvents,
  type SocketData,
} from '@voidlink/shared';
import { AppError } from '../lib/errors';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { SlidingWindowLimiter } from '../lib/rate-limiter';
import { rooms } from '../lib/realtime';
import * as callService from '../services/call.service';
import { toUserSummary, userSummarySelect } from '../services/dto';
import { authenticateSocket } from './auth';

type SignalingServer = Namespace<
  SignalingClientEvents,
  SignalingServerEvents,
  Record<string, never>,
  SocketData
>;

const inviteLimiter = new SlidingWindowLimiter(10, 60_000);
const relayLimiter = new SlidingWindowLimiter(120, 10_000);
const TERMINAL: ReadonlyArray<string> = ['ENDED', 'MISSED', 'DECLINED', 'BUSY', 'FAILED'];

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof AppError) return error.message;
  return fallback;
}

function fail(socket: { data: SocketData }, event: string, error: unknown) {
  logger.warn('signaling event failed', {
    event,
    error: error instanceof Error ? error.message : String(error),
    userId: socket.data.userId,
  });
}

/**
 * Call events reach every participant's tabs (they may not have joined the
 * call room before answering) as well as the call room itself. Socket.IO
 * unions the rooms and delivers once per socket.
 */
function callAudience(io: SignalingServer, call: CallDTO) {
  let target = io.to(rooms.call(call.id));
  for (const participant of call.participants) {
    target = target.to(rooms.user(participant.userId));
  }
  return target;
}

function publish(io: SignalingServer, call: CallDTO, changedUserId?: string) {
  if (changedUserId) {
    const participant = call.participants.find((row) => row.userId === changedUserId);
    if (participant) {
      callAudience(io, call).emit('call:participant', {
        callId: call.id,
        participant,
      });
    }
  }

  if (TERMINAL.includes(call.status)) {
    callAudience(io, call).emit('call:ended', {
      callId: call.id,
      reason: call.endReason ?? 'HANGUP',
      durationSeconds: call.durationSeconds,
    });
    // The room only exists for this call; free the sockets for the next one.
    io.socketsLeave(rooms.call(call.id));
  }
}

async function loadHandshakeUser(userId: string) {
  const row = await prisma.user.findUnique({ where: { id: userId }, select: userSummarySelect });
  return row ? toUserSummary(row) : null;
}

export function attachSignaling(io: SignalingServer): void {
  io.use(authenticateSocket);

  io.on('connection', (socket) => {
    const userId = socket.data.userId;
    socket.join(rooms.user(userId));

    // Reconnect/refresh: rejoin rooms for calls this account is still in.
    void prisma.callParticipant
      .findMany({
        where: {
          userId,
          state: { in: ['INVITED', 'RINGING', 'JOINED', 'DISCONNECTED'] },
          call: { status: { in: ['RINGING', 'ACTIVE'] } },
        },
        select: { callId: true },
      })
      .then((rows) => {
        for (const row of rows) void socket.join(rooms.call(row.callId));
      })
      .catch((error) => logger.warn('call room join failed', { error: String(error) }));

    socket.on('call:invite', async (input, ack) => {
      try {
        if (!inviteLimiter.take(userId)) {
          ack({ ok: false, error: 'You are starting calls too quickly' });
          return;
        }

        const parsed = createCallSchema.safeParse(input);
        if (!parsed.success) {
          ack({ ok: false, error: 'Invalid call' });
          return;
        }

        const call = await callService.create(userId, parsed.data);
        await socket.join(rooms.call(call.id));

        const from = await loadHandshakeUser(userId);
        if (from) {
          for (const participant of call.participants) {
            if (participant.userId === userId) continue;
            io.to(rooms.user(participant.userId)).emit('call:incoming', {
              callId: call.id,
              from,
              kind: call.kind,
              scope: call.scope,
              conversationId: call.conversationId,
              expiresAt: call.ringExpiresAt ?? new Date().toISOString(),
            });
          }
        }

        ack({ ok: true, call });
      } catch (error) {
        fail(socket, 'call:invite', error);
        ack({ ok: false, error: errorMessage(error, 'Call failed') });
      }
    });

    const handleAction = async (
      event: 'call:accept' | 'call:decline' | 'call:busy' | 'call:end',
      input: unknown,
      ack?: (result: CallAck) => void,
    ) => {
      try {
        const parsed = callActionSchema.safeParse(input);
        if (!parsed.success) {
          ack?.({ ok: false, error: 'Invalid call' });
          return;
        }

        const { callId } = parsed.data;
        let call: CallDTO;
        if (event === 'call:accept') {
          call = await callService.accept(userId, callId);
          await socket.join(rooms.call(call.id));
        } else if (event === 'call:decline') {
          call = await callService.decline(userId, callId);
        } else if (event === 'call:busy') {
          call = await callService.busy(userId, callId);
        } else {
          call = await callService.end(userId, callId);
        }

        publish(io, call, userId);
        ack?.({ ok: true, call });
      } catch (error) {
        fail(socket, event, error);
        ack?.({ ok: false, error: errorMessage(error, 'Call action failed') });
      }
    };

    socket.on('call:accept', (input, ack) => void handleAction('call:accept', input, ack));
    socket.on('call:decline', (input, ack) => void handleAction('call:decline', input, ack));
    socket.on('call:busy', (input, ack) => void handleAction('call:busy', input, ack));
    socket.on('call:end', (input, ack) => void handleAction('call:end', input, ack));

    socket.on('call:reconnect', async (input) => {
      const parsed = callActionSchema.safeParse(input);
      if (!parsed.success) return;
      try {
        const { call } = await callService.get(userId, parsed.data.callId);
        await socket.join(rooms.call(call.id));
      } catch (error) {
        fail(socket, 'call:reconnect', error);
      }
    });

    const handleRelay = async (input: unknown, kind: RtcSignalEvent['kind']) => {
      try {
        if (!relayLimiter.take(userId)) return;

        const parsed = rtcSignalSchema.safeParse({ ...(input as object), kind });
        if (!parsed.success) return;

        const target = parsed.data;
        await callService.assertRelayAllowed(userId, target.callId, target.toUserId);

        const event: RtcSignalEvent = {
          callId: target.callId,
          fromUserId: userId,
          kind,
          ...(target.kind === 'ice'
            ? { candidate: target.candidate }
            : { sdp: target.sdp }),
        };
        io.to(rooms.user(target.toUserId)).emit('rtc:signal', event);
      } catch (error) {
        fail(socket, `rtc:${kind}`, error);
      }
    };

    socket.on('rtc:offer', (input) => void handleRelay(input, 'offer'));
    socket.on('rtc:answer', (input) => void handleRelay(input, 'answer'));
    socket.on('rtc:ice', (input) => void handleRelay(input, 'ice'));

    socket.on('call:media', async (input) => {
      try {
        const parsed = callMediaSchema.safeParse(input);
        if (!parsed.success) return;
        const call = await callService.setMedia(userId, parsed.data);
        publish(io, call, userId);
      } catch (error) {
        fail(socket, 'call:media', error);
      }
    });

    socket.on('call:quality', async (input) => {
      try {
        const parsed = callQualitySchema.safeParse(input);
        if (!parsed.success) return;
        const call = await callService.setQuality(userId, parsed.data);
        publish(io, call, userId);
        io.to(rooms.call(call.id)).emit('call:quality', {
          callId: call.id,
          userId,
          rtt: parsed.data.rtt,
          loss: parsed.data.loss,
          level: parsed.data.level,
        });
      } catch (error) {
        fail(socket, 'call:quality', error);
      }
    });
  });
}
