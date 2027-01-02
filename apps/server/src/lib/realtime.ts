import type { Namespace } from 'socket.io';
import { logger } from './logger';
import { prisma } from './prisma';
import { nextPresenceSeq } from './presenceSeq';
import { maskBlockedMessage } from '../services/dto';
import type {
  CallDTO,
  CallNotificationDTO,
  CallPresenceEvent,
  ChatClientEvents,
  ChatServerEvents,
  ConversationDTO,
  MessageDTO,
  MessageDeletedUpdate,
  MessageStarUpdate,
  NotificationReadEvent,
  PresenceClientEvents,
  PresenceServerEvents,
  PresenceUpdate,
  ReactionUpdatedUpdate,
  ReceiptUpdate,
  SessionRevokedReason,
  SignalingClientEvents,
  SignalingServerEvents,
  SocketData,
  StoryDTO,
  StoryExpiredEvent,
  TypingUpdate,
} from '@voidlink/shared';

type ChatServer = Namespace<
  ChatClientEvents,
  ChatServerEvents,
  Record<string, never>,
  SocketData
>;
type PresenceServer = Namespace<
  PresenceClientEvents,
  PresenceServerEvents,
  Record<string, never>,
  SocketData
>;
type SignalingServer = Namespace<
  SignalingClientEvents,
  SignalingServerEvents,
  Record<string, never>,
  SocketData
>;

let chatServer: ChatServer | null = null;
let presenceServer: PresenceServer | null = null;
let signalingServer: SignalingServer | null = null;

export function registerRealtime(chat: ChatServer, presence: PresenceServer) {
  chatServer = chat;
  presenceServer = presence;
}

export function registerSignaling(signaling: SignalingServer) {
  signalingServer = signaling;
}

export const rooms = {
  conversation: (conversationId: string) => `conv:${conversationId}`,
  user: (userId: string) => `user:${userId}`,
  call: (callId: string) => `call:${callId}`,
};

/**
 * Call events reach every participant's tabs (they may not have joined the call
 * room before answering) as well as the call room itself. Socket.IO unions the
 * rooms and delivers once per socket.
 */
function callAudience(call: CallDTO) {
  if (!signalingServer) return null;
  let target = signalingServer.to(rooms.call(call.id));
  for (const participant of call.participants) {
    target = target.to(rooms.user(participant.userId));
  }
  return target;
}

/** A missed-call notification only ever reaches the account it belongs to. */
export function emitCallNotification(userId: string, notification: CallNotificationDTO) {
  signalingServer?.to(rooms.user(userId)).emit('call:notification', notification);
}

/** Tells every tab of the account that its call notifications were read. */
export function emitNotificationRead(userId: string, event: NotificationReadEvent) {
  signalingServer?.to(rooms.user(userId)).emit('notification:read', event);
}

/** Fans one participant's state change out to the call and every member's tabs. */
export function emitCallParticipant(call: CallDTO, userId: string) {
  const participant = call.participants.find((row) => row.userId === userId);
  if (!participant) return;
  callAudience(call)?.emit('call:participant', { callId: call.id, participant });
}

/**
 * Whether any node still holds a socket for this call: a socket in the call room,
 * or — while the call is still ringing — any participant online at all. Uses the
 * adapter, so with the Redis adapter this sees sockets on every instance.
 */
export async function hasLiveCallSockets(call: CallDTO): Promise<boolean> {
  if (!signalingServer) return false;
  const sockets = await signalingServer.fetchSockets();
  if (sockets.some((socket) => socket.rooms.has(rooms.call(call.id)))) return true;
  if (call.status !== 'RINGING') return false;

  const participants = new Set(call.participants.map((row) => row.userId));
  return sockets.some((socket) => participants.has(socket.data.userId));
}

/**
 * Whether a call can still be joined, pushed to every member of its
 * conversation so the conversation list needs no request of its own.
 *
 * The sequence is claimed here, after the write that changed the call has
 * committed, so a snapshot that was read before this point is older than this
 * event and cannot undo it on a client.
 */
export async function emitCallPresence(call: CallDTO) {
  if (!signalingServer) return;
  const joinable = call.scope === 'GROUP' && call.status === 'ACTIVE' ? call : null;
  try {
    const seq = await nextPresenceSeq();
    const event: CallPresenceEvent = {
      conversationId: call.conversationId,
      call: joinable,
      seq,
    };
    for (const participant of call.participants) {
      signalingServer.to(rooms.user(participant.userId)).emit('call:presence', event);
    }
  } catch (error) {
    // The call itself already changed; a client that missed this push corrects
    // itself on its next sync rather than seeing the action fail.
    logger.warn('call presence push failed', {
      callId: call.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Announces a finished call and releases its room. Background jobs (ring sweep,
 * disconnect grace, boot reaper) use this so a client never keeps a dead call.
 */
export function emitCallEnded(call: CallDTO) {
  callAudience(call)?.emit('call:ended', {
    callId: call.id,
    reason: call.endReason ?? 'HANGUP',
    durationSeconds: call.durationSeconds,
  });
  // A call that is over is no longer joinable anywhere in the app.
  void emitCallPresence(call);
  signalingServer?.socketsLeave(rooms.call(call.id));
}

/**
 * Which of these accounts have a chat socket on any instance. Used to decide
 * whether a new message needs a push: an open tab already got the message.
 */
export async function socketsOnline(userIds: string[]): Promise<Set<string>> {
  if (!chatServer || userIds.length === 0) return new Set();
  const wanted = new Set(userIds);
  const online = new Set<string>();
  for (const socket of await chatServer.fetchSockets()) {
    const userId = socket.data.userId;
    if (wanted.has(userId)) online.add(userId);
  }
  return online;
}

/** A room socket as far as these helpers need it; works across adapters. */
interface RoomSocket {
  id: string;
  data: { userId: string };
  emit: (event: string, payload: unknown) => void;
}

async function roomSockets(conversationId: string): Promise<RoomSocket[]> {
  if (!chatServer) return [];
  const sockets = await chatServer.in(rooms.conversation(conversationId)).fetchSockets();
  return sockets as unknown as RoomSocket[];
}

/** Which of these room members blocked the sender (one-way). */
async function blockersOf(blockerIds: string[], senderId: string): Promise<Set<string>> {
  if (blockerIds.length === 0) return new Set();
  const rows = await prisma.block.findMany({
    where: { blockedId: senderId, blockerId: { in: blockerIds } },
    select: { blockerId: true },
  });
  return new Set(rows.map((row) => row.blockerId));
}

function room(conversationId: string) {
  return rooms.conversation(conversationId);
}

/**
 * A message event is built once for the sender, but a blocker in the same
 * group must receive only the collapsed copy. When no room member blocked the
 * sender the event still goes out as one broadcast.
 */
async function emitMessageEvent(
  conversationId: string,
  event: 'message:new' | 'message:update',
  message: MessageDTO,
  group: boolean,
): Promise<void> {
  if (!chatServer) return;
  const senderId = group ? message.sender?.id : undefined;
  // Stars are private to one account; a room event never carries the actor's
  // star state. A reader's own tabs keep their star and learn changes from
  // `message:starred` instead.
  const shared = { ...message, starred: false };
  if (!senderId) {
    chatServer.to(room(conversationId)).emit(event, shared);
    return;
  }
  const sockets = await roomSockets(conversationId);
  if (sockets.length === 0) return;
  const blockedBy = await blockersOf(
    [...new Set(sockets.map((socket) => socket.data.userId))],
    senderId,
  );
  if (blockedBy.size === 0) {
    chatServer.to(room(conversationId)).emit(event, shared);
    return;
  }
  const masked = maskBlockedMessage(message);
  for (const socket of sockets) {
    socket.emit(event, blockedBy.has(socket.data.userId) ? masked : shared);
  }
}

/** Best-effort fan-out: REST writes still succeed when no socket server is attached (tests). */
export function emitMessage(
  conversationId: string,
  message: MessageDTO,
  options: { group?: boolean } = {},
) {
  void emitMessageEvent(conversationId, 'message:new', message, Boolean(options.group)).catch(
    (error) => logger.warn('message emit failed', { error: String(error) }),
  );
}

export function emitMessageUpdate(message: MessageDTO, options: { group?: boolean } = {}) {
  void emitMessageEvent(
    message.conversationId,
    'message:update',
    message,
    Boolean(options.group),
  ).catch((error) => logger.warn('message update emit failed', { error: String(error) }));
}

export function emitMessageDeleted(
  conversationId: string,
  update: MessageDeletedUpdate,
  options: { group?: boolean } = {},
) {
  const senderId = options.group ? update.message?.sender?.id : undefined;
  if (!chatServer || !senderId || !update.message) {
    chatServer?.to(room(conversationId)).emit('message:deleted', update);
    return;
  }
  void (async () => {
    if (!chatServer) return;
    const sockets = await roomSockets(conversationId);
    if (sockets.length === 0) return;
    const blockedBy = await blockersOf(
      [...new Set(sockets.map((socket) => socket.data.userId))],
      senderId,
    );
    if (blockedBy.size === 0) {
      chatServer.to(room(conversationId)).emit('message:deleted', update);
      return;
    }
    const masked: MessageDeletedUpdate = {
      ...update,
      message: maskBlockedMessage(update.message!),
    };
    for (const socket of sockets) {
      socket.emit('message:deleted', blockedBy.has(socket.data.userId) ? masked : update);
    }
  })().catch((error) => logger.warn('message delete emit failed', { error: String(error) }));
}

/**
 * Tells every live socket of an account that its sessions ended, then closes
 * it. Best effort: the token version check already stops a reconnect, and a
 * failed disconnect must not undo the ban, reset or sign-out that committed.
 */
async function disconnectInNamespace(
  server: { in(room: string): unknown } | null,
  userId: string,
  reason: SessionRevokedReason,
): Promise<void> {
  if (!server) return;
  try {
    const broadcaster = server.in(rooms.user(userId)) as {
      fetchSockets(): Promise<
        Array<{ emit(event: string, payload: unknown): void; disconnect(close?: boolean): void }>
      >;
    };
    for (const socket of await broadcaster.fetchSockets()) {
      socket.emit('session:revoked', { reason });
      socket.disconnect(true);
    }
  } catch (error) {
    logger.warn('socket disconnect failed', {
      userId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** Closes every live socket of the account across chat, presence and signaling. */
export async function disconnectUserSockets(
  userId: string,
  reason: SessionRevokedReason,
): Promise<void> {
  await Promise.all([
    disconnectInNamespace(chatServer, userId, reason),
    disconnectInNamespace(presenceServer, userId, reason),
    disconnectInNamespace(signalingServer, userId, reason),
  ]);
}

/** A per-user hide only reaches that account's own tabs. */
export function emitMessageDeletedToUser(userId: string, update: MessageDeletedUpdate) {
  chatServer?.to(rooms.user(userId)).emit('message:deleted', update);
}

/** Undo of a per-user hide reaches only that account's own tabs. */
export function emitMessageRestored(userId: string, message: MessageDTO) {
  chatServer?.to(rooms.user(userId)).emit('message:restored', message);
}

/** A private star change reaches only that account's own tabs. */
export function emitMessageStarredToUser(userId: string, update: MessageStarUpdate) {
  chatServer?.to(rooms.user(userId)).emit('message:starred', update);
}

export function emitReactionUpdated(conversationId: string, update: ReactionUpdatedUpdate) {
  if (!chatServer) return;
  void (async () => {
    if (!chatServer) return;
    const sockets = await roomSockets(conversationId);
    if (sockets.length === 0) return;
    const reactorIds = [
      ...new Set(update.reactions.flatMap((reaction) => reaction.users.map((user) => user.id))),
    ];
    if (reactorIds.length === 0) {
      chatServer.to(room(conversationId)).emit('reaction:updated', update);
      return;
    }
    const rows = await prisma.block.findMany({
      where: {
        blockerId: { in: [...new Set(sockets.map((socket) => socket.data.userId))] },
        blockedId: { in: reactorIds },
      },
      select: { blockerId: true, blockedId: true },
    });
    if (rows.length === 0) {
      chatServer.to(room(conversationId)).emit('reaction:updated', update);
      return;
    }
    const hiddenBy = new Map<string, Set<string>>();
    for (const row of rows) {
      const set = hiddenBy.get(row.blockerId) ?? new Set<string>();
      set.add(row.blockedId);
      hiddenBy.set(row.blockerId, set);
    }
    for (const socket of sockets) {
      const hidden = hiddenBy.get(socket.data.userId);
      if (!hidden || hidden.size === 0) {
        socket.emit('reaction:updated', update);
        continue;
      }
      const reactions = update.reactions
        .map((reaction) => {
          const users = reaction.users.filter((user) => !hidden.has(user.id));
          return users.length === 0 ? null : { ...reaction, count: users.length, users };
        })
        .filter((reaction): reaction is ReactionUpdatedUpdate['reactions'][number] => reaction !== null);
      socket.emit('reaction:updated', { ...update, reactions });
    }
  })().catch((error) => logger.warn('reaction emit failed', { error: String(error) }));
}

export function emitReceipts(update: ReceiptUpdate) {
  chatServer?.to(rooms.conversation(update.conversationId)).emit('receipt:update', update);
}

export function emitTyping(update: TypingUpdate, exceptSocketId?: string) {
  if (!chatServer) return;
  if (!exceptSocketId) {
    chatServer.to(room(update.conversationId)).emit('typing', update);
    return;
  }
  void (async () => {
    if (!chatServer) return;
    const sockets = await roomSockets(update.conversationId);
    if (sockets.length === 0) return;
    const targetIds = [...new Set(sockets.map((socket) => socket.data.userId))];
    const blockedBy = await blockersOf(targetIds, update.userId);
    for (const socket of sockets) {
      if (socket.id === exceptSocketId) continue;
      if (blockedBy.has(socket.data.userId)) continue;
      socket.emit('typing', update);
    }
  })().catch((error) => logger.warn('typing emit failed', { error: String(error) }));
}

export function emitConversationToUser(userId: string, conversation: ConversationDTO) {
  chatServer?.to(rooms.user(userId)).emit('conversation:new', conversation);
}

/** A per-viewer conversation changed: new info, roster, role or mute state. */
export function emitConversationUpdate(userId: string, conversation: ConversationDTO) {
  chatServer?.to(rooms.user(userId)).emit('conversation:update', conversation);
}

/** The account left or was removed; every open tab drops the chat. */
export function emitConversationRemoved(userId: string, conversationId: string) {
  chatServer?.to(rooms.user(userId)).emit('conversation:removed', { conversationId });
}

/** Stops this account from receiving live room traffic for a chat it left. */
export async function removeUserFromConversationRoom(
  userId: string,
  conversationId: string,
): Promise<void> {
  if (!chatServer) return;
  const room = rooms.conversation(conversationId);
  for (const socket of await chatServer.fetchSockets()) {
    if (socket.data.userId === userId) socket.leave(room);
  }
}

/** One story broadcast to every account that can see it, plus the author. */
export function emitStory(userIds: string[], story: StoryDTO) {
  if (!chatServer) return;
  for (const userId of new Set(userIds)) {
    chatServer.to(rooms.user(userId)).emit('story:new', story);
  }
}

export function emitStoryExpired(userId: string, event: StoryExpiredEvent) {
  chatServer?.to(rooms.user(userId)).emit('story:expired', event);
}

export function emitPresence(userIds: string[], update: PresenceUpdate) {
  if (!presenceServer) return;
  for (const userId of userIds) {
    presenceServer.to(rooms.user(userId)).emit('presence:update', update);
  }
}

export function emitPresenceSnapshot(userId: string, entries: PresenceUpdate[]) {
  presenceServer?.to(rooms.user(userId)).emit('presence:snapshot', entries);
}
