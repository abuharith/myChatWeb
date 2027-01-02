import type {
  CallDTO,
  CallEndReason,
  CallKind,
  CallMessageSummary,
  CallScope,
  CallParticipantDTO,
  ConnectionQuality,
  RtcIceCandidate,
  RtcSignalEvent,
} from './calls';
import type { ParticipantRole } from './groups';
import type { LinkPreviewDTO } from './links';
import type { CallNotificationDTO, NotificationReadEvent } from './notifications';
import type { SendMessageInput } from './schemas';
import type { StoryDTO, StoryExpiredEvent } from './stories';

export type Presence = 'ONLINE' | 'AWAY' | 'DND' | 'OFFLINE';
export type ReceiptState = 'SENT' | 'DELIVERED' | 'READ';
export type MessageType =
  | 'TEXT'
  | 'IMAGE'
  | 'VIDEO'
  | 'AUDIO'
  | 'VOICE'
  | 'FILE'
  | 'SYSTEM'
  | 'CALL'
  | 'STORY_REPLY';

export interface UserSummaryDTO {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  presence: Presence;
  lastSeenAt: string | null;
}

export interface AuthUserDTO {
  id: string;
  username: string;
  displayName: string;
  email: string;
  avatarUrl: string | null;
  /** Drives the admin entry in the dock; the server still guards every admin route. */
  role: 'USER' | 'MODERATOR' | 'ADMIN';
}

export interface AuthResponse {
  user: AuthUserDTO;
  accessToken: string;
}

/** Register and password reset also hand back a fresh one-time recovery code. */
export interface AuthRecoveryResponse extends AuthResponse {
  recoveryCode: string;
}

export interface ReceiptDTO {
  userId: string;
  state: ReceiptState;
}

export type AttachmentKind = 'IMAGE' | 'VIDEO' | 'AUDIO' | 'VOICE' | 'FILE';

export interface AttachmentDTO {
  id: string;
  kind: AttachmentKind;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  blurhash: string | null;
  waveform: number[] | null;
  /** Signed, time-limited media URL. Null for view-once media until it is opened. */
  url: string | null;
  thumbnailUrl: string | null;
  viewOnce: boolean;
  openedAt: string | null;
}

/** One item in a chat's shared media panel; newest message first. */
export interface ConversationMediaItemDTO extends AttachmentDTO {
  messageId: string;
  createdAt: string;
}

/** One page of a chat's shared media; pass `nextCursor` back for older items. */
export interface ConversationMediaPage {
  media: ConversationMediaItemDTO[];
  hasMore: boolean;
  nextCursor: string | null;
}

/** One shared media item from any chat the caller belongs to. */
export interface GalleryMediaItemDTO extends ConversationMediaItemDTO {
  conversationId: string;
  /** Group title or the other person's display name. */
  conversationName: string;
}

/** One page of the cross-chat gallery; pass `nextCursor` back for older items. */
export interface GalleryMediaPage {
  media: GalleryMediaItemDTO[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface PresignedUploadDTO {
  uploadId: string;
  key: string;
  url: string;
  expiresIn: number;
  headers: Record<string, string>;
}

export interface CompletedUploadDTO {
  uploadId: string;
  attachment: AttachmentDTO;
}

/** Fresh signed delivery URLs for an attachment whose previous URLs expired. */
export interface AttachmentUrlsDTO {
  url: string;
  thumbnailUrl: string | null;
  expiresAt: string;
}

export interface OpenViewOnceDTO {
  url: string;
  expiresAt: string;
}

/** Quoted preview of the message a reply answers, carried with the reply. */
export interface ReplyPreviewDTO {
  id: string;
  seq: string;
  senderId: string | null;
  senderName: string | null;
  type: MessageType;
  body: string | null;
  deleted: boolean;
}

export interface ReactionUserDTO {
  id: string;
  displayName: string;
}

/** One emoji's reactions on a message, with who reacted in the order they did. */
export interface ReactionSummaryDTO {
  emoji: string;
  count: number;
  users: ReactionUserDTO[];
}

export interface MessageDTO {
  id: string;
  clientId: string;
  conversationId: string;
  seq: string;
  type: MessageType;
  body: string | null;
  encrypted: boolean;
  sender: UserSummaryDTO | null;
  replyToId: string | null;
  /** Quoted original; null when this message is not a reply or it was tombstoned. */
  replyTo: ReplyPreviewDTO | null;
  /** Grouped by emoji; empty for a tombstone. */
  reactions: ReactionSummaryDTO[];
  /** This message is a copy forwarded from another chat. */
  forwarded: boolean;
  /** This message is pinned in its chat for all members. */
  pinned: boolean;
  /** The viewer starred this message; private to the account. */
  starred: boolean;
  /** Link preview cards for links in the text; empty for tombstones and blocked senders. */
  linkPreviews: LinkPreviewDTO[];
  createdAt: string;
  editedAt: string | null;
  deletedForEveryone: boolean;
  receipts: ReceiptDTO[];
  attachments: AttachmentDTO[];
  viewOnce: boolean;
  viewedAt: string | null;
  /** Convenience aggregate for own messages: the weakest recipient state. */
  status: 'SENT' | 'DELIVERED' | 'READ' | null;
  /** Call context for `type: 'CALL'` timeline messages, null otherwise. */
  call: CallMessageSummary | null;
  /**
   * The viewer blocked this group message's sender. The server withholds the
   * sender, body, media, quote and reactions until the viewer reveals it.
   */
  senderBlocked?: boolean;
}

export interface ConversationParticipantDTO extends UserSummaryDTO {
  role: ParticipantRole;
  joinedAt: string;
}

export interface ConversationDTO {
  id: string;
  type: 'DIRECT' | 'GROUP';
  title: string | null;
  description: string | null;
  avatarUrl: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
  /** The caller's role in this chat; in groups OWNER and ADMIN can manage it. */
  myRole: ParticipantRole;
  /** When the caller muted this chat, or null when not muted. */
  mutedUntil: string | null;
  /** The caller pinned this chat; pinned chats sort first, up to 5 per account. */
  pinned: boolean;
  /** The caller archived this chat; it is hidden from the caller's main list. */
  archived: boolean;
  /** A private chat with the caller's own account, titled "Saved messages". */
  saved: boolean;
  participants: ConversationParticipantDTO[];
  /** The other participant in a DIRECT conversation. */
  peer: UserSummaryDTO | null;
  lastMessage: {
    body: string | null;
    type: MessageType;
    senderId: string | null;
    createdAt: string;
    /** For a CALL message: enough to say "Video call · 35s" in the list preview. */
    call?: Pick<CallMessageSummary, 'kind' | 'status' | 'durationSeconds'> | null;
    /** The viewer blocked the sender; the preview text is withheld. */
    blockedSender?: boolean;
  } | null;
}

export interface ReceiptUpdate {
  conversationId: string;
  userId: string;
  messageIds: string[];
  state: ReceiptState;
}

export interface MessageDeletedUpdate {
  conversationId: string;
  messageId: string;
  scope: 'me' | 'everyone';
  deletedBy: string;
  /** Tombstone for everyone; null when the message was only hidden for the caller. */
  message: MessageDTO | null;
}

export interface ReactionUpdatedUpdate {
  messageId: string;
  conversationId: string;
  reactions: ReactionSummaryDTO[];
}

export interface ReactionToggleAck {
  ok: boolean;
  reactions?: ReactionSummaryDTO[];
  error?: string;
}

export interface MessageEditAck {
  ok: boolean;
  message?: MessageDTO;
  error?: string;
}

export interface MessageForwardAck {
  ok: boolean;
  messages?: MessageDTO[];
  error?: string;
}

export interface MessagePinAck {
  ok: boolean;
  message?: MessageDTO;
  error?: string;
}

export interface TypingUpdate {
  conversationId: string;
  userId: string;
  displayName: string;
  until: number;
}

export interface PresenceUpdate {
  userId: string;
  presence: Presence;
  lastSeenAt: string | null;
}

export interface MessagePage {
  messages: MessageDTO[];
  hasMore: boolean;
}

/** One full-text hit; its body carries `SEARCH_HIGHLIGHT` around the matches. */
export interface MessageSearchHit {
  message: MessageDTO;
  snippet: string;
}

export interface MessageSearchPage {
  hits: MessageSearchHit[];
  hasMore: boolean;
  /** Rank and sequence of the last hit, for the next page. */
  nextCursor: string | null;
}

/** One message this account starred, with the chat it came from. */
export interface StarredMessageDTO {
  message: MessageDTO;
  conversationId: string;
  /** Group title, the other person's name, or "Saved messages". */
  conversationName: string;
  conversationType: 'DIRECT' | 'GROUP';
  starredAt: string;
}

/** One page of this account's starred messages; newest star first. */
export interface StarredMessagesPage {
  items: StarredMessageDTO[];
  hasMore: boolean;
  nextCursor: string | null;
}

/** Private star state of one message, sent only to the account's own tabs. */
export interface MessageStarUpdate {
  messageId: string;
  conversationId: string;
  starred: boolean;
}

export interface SendAck {
  ok: boolean;
  message?: MessageDTO;
  error?: string;
}

/** Why the server ended every session of an account. */
export type SessionRevokedReason = 'signed_out_all' | 'banned' | 'password_reset';

/** Sent just before the server closes a socket whose sessions ended. */
export interface SessionRevokedEvent {
  reason: SessionRevokedReason;
}

/** /chat namespace */
export interface ChatServerEvents {
  /** The account signed out everywhere, was banned, or reset its password. */
  'session:revoked': (event: SessionRevokedEvent) => void;
  'message:new': (message: MessageDTO) => void;
  /** A stored message whose server-side state changed, e.g. a CALL's status. */
  'message:update': (message: MessageDTO) => void;
  'message:deleted': (update: MessageDeletedUpdate) => void;
  /** This account's own tabs undo a delete-for-me and show the message again. */
  'message:restored': (message: MessageDTO) => void;
  /** This account's own tabs learn that a message was starred or unstarred. */
  'message:starred': (update: MessageStarUpdate) => void;
  /** A message's reaction summary changed; sent to the whole conversation. */
  'reaction:updated': (update: ReactionUpdatedUpdate) => void;
  'receipt:update': (update: ReceiptUpdate) => void;
  typing: (update: TypingUpdate) => void;
  'conversation:new': (conversation: ConversationDTO) => void;
  /** Group info, member list, roles or mute state changed; per-viewer DTO. */
  'conversation:update': (conversation: ConversationDTO) => void;
  /** This account was removed from the chat or left it. */
  'conversation:removed': (event: { conversationId: string }) => void;
  /** A contact posted a story, or this account posted one itself. */
  'story:new': (story: StoryDTO) => void;
  'story:expired': (event: StoryExpiredEvent) => void;
}

export interface ChatClientEvents {
  'message:send': (input: SendMessageInput, ack: (result: SendAck) => void) => void;
  'message:delivered': (input: { conversationId: string; messageIds: string[] }) => void;
  'message:read': (input: { conversationId: string; messageIds?: string[] }) => void;
  /** Copies a message into other chats the caller is in; each room gets `message:new`. */
  'message:forward': (
    input: { messageId: string; conversationIds: string[] },
    ack: (result: MessageForwardAck) => void,
  ) => void;
  /** Pins or unpins a message for the whole chat; the room gets `message:update`. */
  'message:pin': (
    input: { messageId: string; pinned: boolean },
    ack: (result: MessagePinAck) => void,
  ) => void;
  /** Rewrites the text of the caller's own message; the room gets `message:update`. */
  'message:edit': (
    input: { messageId: string; body: string },
    ack: (result: MessageEditAck) => void,
  ) => void;
  /** Adds the emoji when absent for this user, removes it when present. */
  'reaction:toggle': (
    input: { messageId: string; emoji: string },
    ack: (result: ReactionToggleAck) => void,
  ) => void;
  'typing:start': (input: { conversationId: string }) => void;
  'typing:stop': (input: { conversationId: string }) => void;
  'conversation:join': (input: { conversationId: string }) => void;
}

/** /presence namespace */
export interface PresenceServerEvents {
  'session:revoked': (event: SessionRevokedEvent) => void;
  'presence:snapshot': (entries: PresenceUpdate[]) => void;
  'presence:update': (update: PresenceUpdate) => void;
}

export interface PresenceClientEvents {
  'presence:set': (input: { status: 'ONLINE' | 'AWAY' | 'DND' }) => void;
}

/** /signaling namespace */
export interface CallIncomingEvent {
  callId: string;
  from: UserSummaryDTO;
  kind: CallKind;
  scope: CallScope;
  conversationId: string;
  expiresAt: string;
}

export interface CallParticipantUpdate {
  callId: string;
  participant: CallParticipantDTO;
}

export interface CallEndedEvent {
  callId: string;
  reason: CallEndReason;
  durationSeconds: number | null;
}

export interface CallQualityEvent {
  callId: string;
  userId: string;
  rtt: number;
  loss: number;
  level: ConnectionQuality;
}

export interface CallReactionEvent {
  callId: string;
  userId: string;
  emoji: string;
}

/** A group call's joinability, pushed to every member of its conversation. */
export interface CallPresenceEvent {
  conversationId: string;
  /** The running group call a member can still join, or null when none is. */
  call: CallDTO | null;
  /**
   * Per-conversation sequence. Every answer about a conversation is ordered by
   * it, so a snapshot read before this event cannot undo it on the client.
   */
  seq: number;
}

/** Every joinable group call, with the sequence each answer was read at. */
export interface CallPresenceSnapshot {
  calls: CallDTO[];
  /**
   * One entry per conversation this account is in, stamped with the sequence
   * the snapshot was read at. A conversation missing from `calls` had no
   * joinable call at that stamp.
   */
  seqs: Record<string, number>;
}

export interface CallAck {
  ok: boolean;
  call?: CallDTO;
  error?: string;
}

export interface SignalingServerEvents {
  'session:revoked': (event: SessionRevokedEvent) => void;
  'call:incoming': (event: CallIncomingEvent) => void;
  /** A missed or declined call recorded for this account, for the Calls badge. */
  'call:notification': (event: CallNotificationDTO) => void;
  /** Another tab or device read the call notifications. */
  'notification:read': (event: NotificationReadEvent) => void;
  'rtc:signal': (event: RtcSignalEvent) => void;
  'call:participant': (update: CallParticipantUpdate) => void;
  'call:quality': (event: CallQualityEvent) => void;
  'call:reaction': (event: CallReactionEvent) => void;
  'call:ended': (event: CallEndedEvent) => void;
  /** A group call started, became joinable or ended, for the conversation list. */
  'call:presence': (event: CallPresenceEvent) => void;
  /** Every group call this account can join right now, answering a sync. */
  'call:presence:snapshot': (snapshot: CallPresenceSnapshot) => void;
}

export interface SignalingClientEvents {
  'call:invite': (
    input: { conversationId: string; kind: CallKind },
    ack: (result: CallAck) => void,
  ) => void;
  'call:accept': (input: { callId: string }, ack?: (result: CallAck) => void) => void;
  'call:decline': (input: { callId: string }, ack?: (result: CallAck) => void) => void;
  'call:busy': (input: { callId: string }, ack?: (result: CallAck) => void) => void;
  'call:end': (input: { callId: string }, ack?: (result: CallAck) => void) => void;
  /** Leaves a group call without ending it for the remaining participants. */
  'call:leave': (input: { callId: string }, ack?: (result: CallAck) => void) => void;
  'call:reconnect': (input: { callId: string }) => void;
  /** Server relays these to one user; the event keeps the peer-directed target. */
  'rtc:offer': (input: { callId: string; toUserId: string; sdp: string }) => void;
  'rtc:answer': (input: { callId: string; toUserId: string; sdp: string }) => void;
  'rtc:ice': (input: {
    callId: string;
    toUserId: string;
    candidate: RtcIceCandidate;
  }) => void;
  'call:media': (input: {
    callId: string;
    muted?: boolean;
    cameraOn?: boolean;
    screenSharing?: boolean;
  }) => void;
  'call:hand': (input: { callId: string; raised: boolean }) => void;
  'call:reaction': (input: { callId: string; emoji: string }) => void;
  'call:quality': (input: {
    callId: string;
    rtt: number;
    loss: number;
    level: ConnectionQuality;
  }) => void;
  /** Asks for the joinable group calls this account has, e.g. on connect. */
  'call:presence:sync': () => void;
}

/** Inter-server socket data attached after handshake authentication. */
export interface SocketData {
  userId: string;
  username: string;
  displayName: string;
}
