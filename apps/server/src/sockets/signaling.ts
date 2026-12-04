import type { Namespace } from 'socket.io';
import { env } from '../config/env';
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
import {
  emitCallEnded,
  emitCallParticipant,
  emitCallPresence,
  rooms,
} from '../lib/realtime';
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

function publish(call: CallDTO, changedUserId?: string) {
  if (changedUserId) emitCallParticipant(call, changedUserId);

  if (TERMINAL.includes(call.status)) emitCallEnded(call);
}

/**
 * A dropped tab keeps its seat for CALL_DISCONNECT_GRACE_SECONDS so a refresh or
 * a flaky network does not kill a healthy call. Only when the grace window
 * elapses without the participant coming back is the call ended.
 */
const disconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();

const disconnectKey = (callId: string, userId: string) => `${callId}:${userId}`;

function cancelDisconnectTimer(callId: string, userId: string): void {
  const key = disconnectKey(callId, userId);
  const timer = disconnectTimers.get(key);
  if (timer) clearTimeout(timer);
  disconnectTimers.delete(key);
}

function scheduleDisconnectEnd(io: SignalingServer, callId: string, userId: string): void {
  cancelDisconnectTimer(callId, userId);
  const timer = setTimeout(() => {
    disconnectTimers.delete(disconnectKey(callId, userId));
    void (async () => {
      // A reconnect can race the stale DISCONNECTED write: if a socket of this
      // account is back in the call room, presence wins over the stored state.
      const peers = await io.in(rooms.call(callId)).fetchSockets();
      if (peers.some((peer) => peer.data.userId === userId)) {
        const call = await callService.restoreDisconnected(userId, callId);
        if (call) {
          cancelDisconnectTimer(call.id, userId);
          emitCallParticipant(call, userId);
        }
        return;
      }

      const call = await callService.endIfStillDisconnected(userId, callId);
      if (call) publish(call, userId);
    })().catch((error) =>
      logger.warn('call disconnect grace failed', {
        callId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }, env.CALL_DISCONNECT_GRACE_SECONDS * 1000);
  if (typeof timer === 'object') timer.unref();
  disconnectTimers.set(disconnectKey(callId, userId), timer);
}

async function loadHandshakeUser(userId: string) {
  const row = await prisma.user.findUnique({
    where: { id: userId },
    select: userSummarySelect,
  });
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

    // Coming back inside the grace window undoes the DISCONNECTED state, so a
    // refresh or a brief network drop never ends a call the user is still on.
    void callService
      .restoreDisconnectedForUser(userId)
      .then((calls) => {
        for (const call of calls) {
          cancelDisconnectTimer(call.id, userId);
          emitCallParticipant(call, userId);
        }
      })
      .catch((error) => logger.warn('call restore failed', { error: String(error) }));

    socket.on('disconnecting', () => {
      void (async () => {
        const rows = await prisma.callParticipant.findMany({
          where: {
            userId,
            state: { in: ['INVITED', 'RINGING', 'JOINED'] },
            call: { status: { in: ['RINGING', 'ACTIVE'] } },
          },
          select: { callId: true, state: true },
        });
        const otherTabs = (await io.in(rooms.user(userId)).fetchSockets()).filter(
          (peer) => peer.id !== socket.id,
        );

        for (const row of rows) {
          // Another tab of the same account holds the seat: in the call room for
          // a joined participant, or anywhere at all while the call rings.
          const stillSeated = otherTabs.some(
            (peer) =>
              peer.data.userId === userId &&
              (row.state !== 'JOINED' || peer.rooms.has(rooms.call(row.callId))),
          );
          if (stillSeated) continue;

          const updated = await callService.markDisconnected(userId, row.callId);
          if (!updated) continue;
          publish(updated, userId);
          scheduleDisconnectEnd(io, row.callId, userId);
        }
      })().catch((error) =>
        logger.warn('call disconnect handling failed', {
          userId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    });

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
      event: 'call:accept' | 'call:decline' | 'call:busy' | 'call:end' | 'call:leave',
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
        } else if (event === 'call:leave') {
          call = await callService.leave(userId, callId);
        } else {
          call = await callService.end(userId, callId);
        }

        publish(call, userId);
        // Accept makes a group call joinable; leave or end can make it not.
        await emitCallPresence(call);
        ack?.({ ok: true, call });
      } catch (error) {
        fail(socket, event, error);
        ack?.({ ok: false, error: errorMessage(error, 'Call action failed') });
      }
    };

    socket.on('call:accept', (input, ack) => void handleAction('call:accept', input, ack));
    socket.on(
      'call:decline',
      (input, ack) => void handleAction('call:decline', input, ack),
    );
    socket.on('call:busy', (input, ack) => void handleAction('call:busy', input, ack));
    socket.on('call:end', (input, ack) => void handleAction('call:end', input, ack));
    socket.on('call:leave', (input, ack) => void handleAction('call:leave', input, ack));

    // A tab that just opened missed every transition so far: answer with the
    // group calls it can join now, stamped so anything newer wins on the client.
    socket.on('call:presence:sync', () => {
      void callService
        .presenceSnapshot(userId)
        .then((snapshot) => socket.emit('call:presence:snapshot', snapshot))
        .catch((error) =>
          logger.warn('call presence sync failed', { error: String(error) }),
        );
    });

    socket.on('call:reconnect', async (input) => {
      const parsed = callActionSchema.safeParse(input);
      if (!parsed.success) return;
      try {
        cancelDisconnectTimer(parsed.data.callId, userId);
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
        publish(call, userId);
      } catch (error) {
        fail(socket, 'call:media', error);
      }
    });

    socket.on('call:quality', async (input) => {
      try {
        const parsed = callQualitySchema.safeParse(input);
        if (!parsed.success) return;
        const call = await callService.setQuality(userId, parsed.data);
        publish(call, userId);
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
