import { io, type Socket } from 'socket.io-client';
import { refreshSession } from './api';
import type {
  ChatClientEvents,
  ChatServerEvents,
  ConversationDTO,
  MessageDTO,
  MessageDeletedUpdate,
  PresenceClientEvents,
  PresenceServerEvents,
  PresenceUpdate,
  ReactionUpdatedUpdate,
  ReceiptUpdate,
  SessionRevokedReason,
  StoryDTO,
  StoryExpiredEvent,
  SignalingClientEvents,
  SignalingServerEvents,
  TypingUpdate,
} from '@voidlink/shared';

export type ChatSocket = Socket<ChatServerEvents, ChatClientEvents>;
export type PresenceSocket = Socket<PresenceServerEvents, PresenceClientEvents>;
export type SignalingSocket = Socket<SignalingServerEvents, SignalingClientEvents>;

export interface RealtimeHandlers {
  onMessage: (message: MessageDTO) => void;
  onMessageUpdate: (message: MessageDTO) => void;
  onMessageDeleted: (update: MessageDeletedUpdate) => void;
  onMessageRestored: (message: MessageDTO) => void;
  onReactionUpdated: (update: ReactionUpdatedUpdate) => void;
  onReceipt: (update: ReceiptUpdate) => void;
  onTyping: (update: TypingUpdate) => void;
  onConversation: (conversation: ConversationDTO) => void;
  onConversationUpdate: (conversation: ConversationDTO) => void;
  onConversationRemoved: (event: { conversationId: string }) => void;
  onStory: (story: StoryDTO) => void;
  onStoryExpired: (event: StoryExpiredEvent) => void;
  onPresence: (update: PresenceUpdate) => void;
  onPresenceSnapshot: (entries: PresenceUpdate[]) => void;
  onConnectionChange: (online: boolean) => void;
  /** The server ended the sessions (sign-out all, ban or password reset). */
  onSessionRevoked?: (reason: SessionRevokedReason) => void;
}

let chatSocket: ChatSocket | null = null;
let presenceSocket: PresenceSocket | null = null;
let signalingSocket: SignalingSocket | null = null;
let recovering = false;
let removeBrowserListeners: (() => void) | null = null;

export function getChatSocket(): ChatSocket | null {
  return chatSocket;
}

export function getSignalingSocket(): SignalingSocket | null {
  return signalingSocket;
}

export function connectRealtime(token: string, handlers: RealtimeHandlers): void {
  disconnectRealtime();

  const options = {
    auth: { token },
    reconnectionDelay: 600,
    reconnectionDelayMax: 5000,
  };

  chatSocket = io('/chat', options);
  presenceSocket = io('/presence', options);
  signalingSocket = io('/signaling', options);

  let sessionEnded = false;
  const handleSessionRevoked = (event: { reason: SessionRevokedReason }) => {
    if (sessionEnded) return;
    sessionEnded = true;
    disconnectRealtime();
    handlers.onSessionRevoked?.(event.reason);
  };
  chatSocket.on('session:revoked', handleSessionRevoked);
  presenceSocket.on('session:revoked', handleSessionRevoked);
  signalingSocket.on('session:revoked', handleSessionRevoked);

  /** Access tokens live 15 minutes; a stale one must be rotated before reconnecting. */
  const recoverToken = async () => {
    if (recovering) return;
    recovering = true;
    try {
      const session = await refreshSession();
      if (!session) return;
      for (const socket of [chatSocket, presenceSocket, signalingSocket]) {
        if (!socket) continue;
        socket.auth = { token: session.accessToken };
        socket.connect();
      }
    } finally {
      recovering = false;
    }
  };

  const onConnectError = (error: Error) => {
    handlers.onConnectionChange(false);
    if (error.message === 'unauthorized') void recoverToken();
  };

  chatSocket.on('connect', () => handlers.onConnectionChange(true));
  chatSocket.on('disconnect', () => handlers.onConnectionChange(false));
  chatSocket.on('connect_error', onConnectError);
  presenceSocket.on('connect_error', onConnectError);
  chatSocket.on('message:new', handlers.onMessage);
  chatSocket.on('message:update', handlers.onMessageUpdate);
  chatSocket.on('message:deleted', handlers.onMessageDeleted);
  chatSocket.on('message:restored', handlers.onMessageRestored);
  chatSocket.on('reaction:updated', handlers.onReactionUpdated);
  chatSocket.on('receipt:update', handlers.onReceipt);
  chatSocket.on('typing', handlers.onTyping);
  chatSocket.on('conversation:new', handlers.onConversation);
  chatSocket.on('conversation:update', handlers.onConversationUpdate);
  chatSocket.on('conversation:removed', handlers.onConversationRemoved);
  chatSocket.on('story:new', handlers.onStory);
  chatSocket.on('story:expired', handlers.onStoryExpired);

  presenceSocket.on('presence:update', handlers.onPresence);
  presenceSocket.on('presence:snapshot', handlers.onPresenceSnapshot);
  presenceSocket.on('connect', () => handlers.onConnectionChange(true));

  // The browser knows about a dropped network before the socket ping timeout
  // does. Show the offline state at once, and reconnect when the network returns.
  const onOffline = () => handlers.onConnectionChange(false);
  const onOnline = () => {
    for (const socket of [chatSocket, presenceSocket, signalingSocket]) {
      if (socket && !socket.connected) socket.connect();
    }
  };
  window.addEventListener('offline', onOffline);
  window.addEventListener('online', onOnline);
  removeBrowserListeners = () => {
    window.removeEventListener('offline', onOffline);
    window.removeEventListener('online', onOnline);
  };
}

export function disconnectRealtime(): void {
  removeBrowserListeners?.();
  removeBrowserListeners = null;
  chatSocket?.removeAllListeners();
  presenceSocket?.removeAllListeners();
  signalingSocket?.removeAllListeners();
  chatSocket?.disconnect();
  presenceSocket?.disconnect();
  signalingSocket?.disconnect();
  chatSocket = null;
  presenceSocket = null;
  signalingSocket = null;
}

export function setPresenceStatus(status: 'ONLINE' | 'AWAY' | 'DND'): void {
  presenceSocket?.emit('presence:set', { status });
}
