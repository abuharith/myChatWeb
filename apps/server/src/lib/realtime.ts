import type { Namespace } from 'socket.io';
import { logger } from './logger';
import { nextPresenceSeq } from './presenceSeq';
import type {
  CallDTO,
  CallNotificationDTO,
  CallPresenceEvent,
  ChatClientEvents,
  ChatServerEvents,
  ConversationDTO,
  MessageDTO,
  MessageDeletedUpdate,
  NotificationReadEvent,
  PresenceClientEvents,
  PresenceServerEvents,
  PresenceUpdate,
  ReactionUpdatedUpdate,
  ReceiptUpdate,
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

/** Best-effort fan-out: REST writes still succeed when no socket server is attached (tests). */
export function emitMessage(conversationId: string, message: MessageDTO) {
  chatServer?.to(rooms.conversation(conversationId)).emit('message:new', message);
}

export function emitMessageUpdate(message: MessageDTO) {
  chatServer
    ?.to(rooms.conversation(message.conversationId))
    .emit('message:update', message);
}

export function emitMessageDeleted(conversationId: string, update: MessageDeletedUpdate) {
  chatServer?.to(rooms.conversation(conversationId)).emit('message:deleted', update);
}

/** A per-user hide only reaches that account's own tabs. */
export function emitMessageDeletedToUser(userId: string, update: MessageDeletedUpdate) {
  chatServer?.to(rooms.user(userId)).emit('message:deleted', update);
}

/** Undo of a per-user hide reaches only that account's own tabs. */
export function emitMessageRestored(userId: string, message: MessageDTO) {
  chatServer?.to(rooms.user(userId)).emit('message:restored', message);
}

export function emitReactionUpdated(conversationId: string, update: ReactionUpdatedUpdate) {
  chatServer?.to(rooms.conversation(conversationId)).emit('reaction:updated', update);
}

export function emitReceipts(update: ReceiptUpdate) {
  chatServer?.to(rooms.conversation(update.conversationId)).emit('receipt:update', update);
}

export function emitTyping(update: TypingUpdate, exceptSocketId?: string) {
  if (!chatServer) return;
  const target = chatServer.to(rooms.conversation(update.conversationId));
  if (exceptSocketId) target.except(exceptSocketId).emit('typing', update);
  else target.emit('typing', update);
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
