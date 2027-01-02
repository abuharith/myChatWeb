import { create } from 'zustand';
import type {
  AttachmentDTO,
  ConversationDTO,
  MessageDTO,
  MessageDeletedUpdate,
  MessagePage,
  MessageStarUpdate,
  PresenceUpdate,
  ReactionSummaryDTO,
  ReactionToggleAck,
  ReactionUpdatedUpdate,
  ReceiptState,
  ReceiptUpdate,
  SendAck,
  SendMessageInput,
  TypingUpdate,
} from '@voidlink/shared';
import { api } from '../lib/api';
import {
  connectRealtime,
  disconnectRealtime,
  getChatSocket,
  getSignalingSocket,
} from '../lib/socket';
import { nextUnread, replayUnread, type UnreadEvent } from '../lib/unread';
import { bindCallSocket, resetCallSession } from './call';
import { useStoriesStore } from './stories';
import { useContactsStore } from './contacts';

interface QueueItem {
  conversationId: string;
  clientId: string;
  type: SendMessageInput['type'];
  body: string;
  replyToId?: string;
  encrypted: boolean;
  attachmentIds: string[];
  viewOnce: boolean;
  queuedAt: number;
}

interface ChatState {
  userId: string | null;
  conversations: ConversationDTO[];
  /** Chats this account archived; hidden from the main list. */
  archivedConversations: ConversationDTO[];
  messages: Record<string, MessageDTO[]>;
  /** More older messages exist above the loaded range. */
  hasMore: Record<string, boolean>;
  /** More newer messages exist below the loaded range. */
  hasMoreNewer: Record<string, boolean>;
  loaded: Record<string, boolean>;
  activeId: string | null;
  presence: Record<string, PresenceUpdate>;
  typing: Record<string, TypingUpdate[]>;
  online: boolean;
  /** Disconnected but trying to come back (socket backoff or browser online). */
  reconnecting: boolean;
  loadingConversations: boolean;
  loadingMessages: boolean;
  error: string | null;
  sendErrors: Record<string, string>;
  /** A failed reaction toggle, keyed by message id; shown under that bubble. */
  reactionErrors: Record<string, string>;
  /** A failed edit, keyed by message id; shown under that bubble. */
  editErrors: Record<string, string>;
  /** A failed pin or unpin, keyed by message id; shown under that bubble and in the tray. */
  pinErrors: Record<string, string>;
  /** A failed pinned-list load, keyed by conversation id; shown in the tray. */
  pinnedErrors: Record<string, string>;
  /** A failed star or unstar, keyed by message id; shown under that bubble. */
  starErrors: Record<string, string>;
  /** A failed pin, unpin, archive or unarchive, keyed by chat id; shown in chat details. */
  conversationErrors: Record<string, string>;
  /** Each chat's pinned messages, newest pin first; an entry exists once loaded. */
  pinned: Record<string, MessageDTO[]>;
  /** A forward page that failed; shown inline with a retry next to the thread. */
  newerErrors: Record<string, string>;
  queue: QueueItem[];
  /**
   * A message to scroll to and flash, set by search jump-to-message. A silent
   * focus restores a reading position instead: it centres the row without the
   * flash, because the reader did not ask for that message.
   */
  focus: { conversationId: string; messageId: string; silent?: boolean } | null;
  /** The message the composer will answer next; null when not replying. */
  replyTarget: { conversationId: string; messageId: string } | null;
  /** The message the composer is editing; null when not editing. */
  editTarget: { conversationId: string; messageId: string } | null;

  startSession: (userId: string, token: string, onSessionRevoked?: () => void) => void;
  reset: () => void;
  loadConversations: () => Promise<void>;
  select: (conversationId: string) => void;
  closeActive: () => void;
  /** Resolves false when the page did not replace the thread (failure or a race). */
  loadMessages: (conversationId: string, before?: string) => Promise<boolean>;
  loadNewer: (conversationId: string) => Promise<void>;
  focusMessage: (
    conversationId: string,
    messageId: string,
    seq: string,
    options?: { silent?: boolean },
  ) => Promise<void>;
  /** Reopens a thread where the reader left it, falling back to the newest page. */
  openThread: (conversationId: string) => Promise<void>;
  /** Drops back to the newest page; false when the reload failed. */
  jumpToLatest: (conversationId: string) => Promise<boolean>;
  /** Remembers the row at the top of the viewport so a reload can land on it. */
  savePosition: (conversationId: string, messageId: string, seq: string) => void;
  /** Forgets a thread the reader left at its newest row, so it reopens there. */
  clearPosition: (conversationId: string) => void;
  clearFocus: () => void;
  setReplyTarget: (conversationId: string, messageId: string) => void;
  clearReplyTarget: () => void;
  setEditTarget: (conversationId: string, messageId: string) => void;
  clearEditTarget: () => void;
  /** Sends the new text over REST; resolves false and records the error on failure. */
  editMessage: (messageId: string, body: string) => Promise<boolean>;
  /** Loads one chat's pins for the tray; a failure is shown in the tray. */
  loadPinned: (conversationId: string) => Promise<void>;
  /** Pins or unpins over REST; resolves false and records the error on failure. */
  pinMessage: (messageId: string, pinned: boolean) => Promise<boolean>;
  /** Stars or unstars a message for this account only; false records an error. */
  starMessage: (messageId: string, starred: boolean) => Promise<boolean>;
  /** Applies a private star change to the open thread and the pinned tray. */
  applyStarred: (update: MessageStarUpdate) => void;
  /** Removes the link preview cards from the caller's own message. */
  removeLinkPreview: (messageId: string) => Promise<boolean>;
  /** Opens the private Saved messages chat, creating it on first use. */
  openSaved: () => Promise<boolean>;
  /** Pins or unpins one chat for this account only; false records an error. */
  pinConversation: (conversationId: string, pinned: boolean) => Promise<boolean>;
  /** Archives or unarchives one chat for this account only; false records an error. */
  archiveConversation: (conversationId: string, archived: boolean) => Promise<boolean>;
  /** Marks a chat unread again for this account; false records an error. */
  markConversationUnread: (conversationId: string) => Promise<boolean>;
  /** Copies a message into other chats over REST; errors are returned, not stored. */
  forwardMessage: (
    messageId: string,
    conversationIds: string[],
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  send: (
    body: string,
    attachments?: AttachmentDTO[],
    options?: { viewOnce?: boolean; replyToId?: string },
  ) => Promise<void>;
  retry: (clientId: string) => void;
  deleteMessage: (messageId: string, scope: 'me' | 'everyone') => Promise<boolean>;
  applyMessageDeleted: (update: MessageDeletedUpdate) => void;
  /** Undoes delete-for-me on the server and puts the message back in the thread. */
  restoreMessage: (messageId: string) => Promise<boolean>;
  applyMessageRestored: (message: MessageDTO) => void;
  burnAttachment: (messageId: string, attachmentId: string) => void;
  markRead: (conversationId: string) => void;
  receive: (message: MessageDTO) => void;
  applyMessageUpdate: (message: MessageDTO) => void;
  /** Reveals one message from a blocked sender and replaces the collapsed copy. */
  revealBlockedMessage: (messageId: string) => Promise<boolean>;
  applyReactionUpdated: (update: ReactionUpdatedUpdate) => void;
  /** Optimistic toggle; reverts and records an error when the server refuses. */
  toggleReaction: (messageId: string, emoji: string, displayName?: string) => void;
  applyReceipt: (update: ReceiptUpdate) => void;
  applyTyping: (update: TypingUpdate) => void;
  applyPresence: (update: PresenceUpdate) => void;
  addConversation: (conversation: ConversationDTO) => void;
  /** Drops a chat after this account left or was removed from it. */
  applyConversationRemoved: (conversationId: string) => void;
  clearError: () => void;
}

const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
const MAX_SEEN_MESSAGES = 5000;

/**
 * Rows kept in memory per conversation. Forward and backward paging each trim
 * the opposite edge, so the loaded range is a window that moves with the reader
 * instead of growing for as long as the thread is scrolled.
 */
export const MAX_WINDOW_MESSAGES = 120;

/**
 * Where each thread was last read from, persisted per account so reopening the
 * app does not throw a reader back to the newest row of a long thread.
 */
interface SavedPosition {
  messageId: string;
  seq: string;
}

let positions: Record<string, SavedPosition> = {};

const positionKey = (userId: string) => `voidlink:position:${userId}`;

function loadPositions(userId: string): Record<string, SavedPosition> {
  try {
    const raw = localStorage.getItem(positionKey(userId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, SavedPosition>)
      : {};
  } catch {
    return {};
  }
}

function persistPositions(
  userId: string | null,
  next: Record<string, SavedPosition>,
): void {
  if (!userId) return;
  try {
    if (Object.keys(next).length === 0) localStorage.removeItem(positionKey(userId));
    else localStorage.setItem(positionKey(userId), JSON.stringify(next));
  } catch {
    // storage may be unavailable (private mode); the in-memory map still works
  }
}

/** Message ids already accounted for, so a replayed socket event cannot double-count. */
const seenMessageIds = new Set<string>();
const seenMessageOrder: string[] = [];

/** Local unread transitions kept only until the next server reconciliation. */
let unreadEpoch = 0;
let unreadLog: UnreadEvent[] = [];

let visibilityHandler: (() => void) | null = null;

/** Only the newest jump may write the thread, so a slow page cannot win. */
let focusRequest = 0;
/** Bumped whenever a thread is replaced or reloaded, to drop stale page merges. */
let threadEpoch = 0;

const queueKey = (userId: string) => `voidlink:queue:${userId}`;

function rememberMessage(id: string): void {
  if (seenMessageIds.has(id)) return;
  seenMessageIds.add(id);
  seenMessageOrder.push(id);
  if (seenMessageOrder.length > MAX_SEEN_MESSAGES) {
    const oldest = seenMessageOrder.shift();
    if (oldest) seenMessageIds.delete(oldest);
  }
}

function logUnread(conversationId: string, kind: UnreadEvent['kind']): void {
  unreadEpoch += 1;
  unreadLog.push({ conversationId, epoch: unreadEpoch, kind });
}

function resetUnreadTracking(): void {
  unreadEpoch = 0;
  unreadLog = [];
  seenMessageIds.clear();
  seenMessageOrder.length = 0;
}

function detachVisibilityHandler(): void {
  if (!visibilityHandler) return;
  document.removeEventListener('visibilitychange', visibilityHandler);
  visibilityHandler = null;
}

/** Reads one stored item, including the older text-only shape. */
function normalizeQueueItem(value: unknown): QueueItem | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (
    typeof raw.conversationId !== 'string' ||
    typeof raw.clientId !== 'string' ||
    typeof raw.body !== 'string'
  ) {
    return null;
  }
  const types: QueueItem['type'][] = ['TEXT', 'IMAGE', 'VIDEO', 'AUDIO', 'VOICE', 'FILE'];
  const type = typeof raw.type === 'string' && types.includes(raw.type as QueueItem['type'])
    ? (raw.type as QueueItem['type'])
    : 'TEXT';
  return {
    conversationId: raw.conversationId,
    clientId: raw.clientId,
    type,
    body: raw.body,
    ...(typeof raw.replyToId === 'string' ? { replyToId: raw.replyToId } : {}),
    encrypted: Boolean(raw.encrypted),
    attachmentIds: Array.isArray(raw.attachmentIds)
      ? raw.attachmentIds.filter((id): id is string => typeof id === 'string')
      : [],
    viewOnce: Boolean(raw.viewOnce),
    queuedAt: typeof raw.queuedAt === 'number' ? raw.queuedAt : Date.now(),
  };
}

/** One entry per client id, in the order the person sent them. */
function loadQueue(userId: string): QueueItem[] {
  try {
    const raw = localStorage.getItem(queueKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const queue: QueueItem[] = [];
    for (const value of parsed) {
      const item = normalizeQueueItem(value);
      if (!item || seen.has(item.clientId)) continue;
      seen.add(item.clientId);
      queue.push(item);
    }
    return queue;
  } catch {
    return [];
  }
}

/** Adds a client id once; a retry of a queued item keeps its original place. */
function upsertQueue(queue: QueueItem[], item: QueueItem): QueueItem[] {
  const index = queue.findIndex((entry) => entry.clientId === item.clientId);
  if (index === -1) return [...queue, item];
  return queue.map((entry, position) =>
    position === index ? { ...item, queuedAt: entry.queuedAt } : entry,
  );
}

function sendInputOf(item: QueueItem): SendMessageInput {
  return {
    conversationId: item.conversationId,
    clientId: item.clientId,
    type: item.type,
    body: item.body,
    encrypted: item.encrypted,
    attachmentIds: item.attachmentIds,
    viewOnce: item.viewOnce,
    ...(item.replyToId ? { replyToId: item.replyToId } : {}),
  };
}

function persistQueue(userId: string | null, queue: QueueItem[]): void {
  if (!userId) return;
  try {
    if (queue.length === 0) localStorage.removeItem(queueKey(userId));
    else localStorage.setItem(queueKey(userId), JSON.stringify(queue));
  } catch {
    // storage may be unavailable (private mode); the in-memory queue still works
  }
}

function sortMessages(messages: MessageDTO[]): MessageDTO[] {
  return [...messages].sort((a, b) => {
    const delta = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    if (delta !== 0) return delta;
    // Same-millisecond sends: the global sequence is the real order.
    const left = BigInt(a.seq);
    const right = BigInt(b.seq);
    if (left !== right) return left < right ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}

/** Pages overlap at their edges by design; later copies replace earlier ones. */
function mergeMessages(...pages: MessageDTO[][]): MessageDTO[] {
  const byId = new Map<string, MessageDTO>();
  for (const page of pages) for (const message of page) byId.set(message.id, message);
  return sortMessages([...byId.values()]);
}

function withoutKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([entry]) => entry !== key));
}

/** The list-row preview that a new message leaves on its chat. */
function conversationPreview(message: MessageDTO, blocked: boolean): NonNullable<ConversationDTO['lastMessage']> {
  return {
    body: blocked ? null : message.body,
    type: message.type,
    senderId: message.sender?.id ?? null,
    createdAt: message.createdAt,
    ...(blocked ? { blockedSender: true } : {}),
  };
}

/**
 * The window a jump should keep: the cap, centred on the row the reader asked
 * for. Every other paging path slices to MAX_WINDOW_MESSAGES, and this is the
 * one that merges two pages at once.
 */
function windowAround(messages: MessageDTO[], messageId: string): MessageDTO[] {
  if (messages.length <= MAX_WINDOW_MESSAGES) return messages;
  const index = messages.findIndex((message) => message.id === messageId);
  const half = Math.floor(MAX_WINDOW_MESSAGES / 2);
  const start = Math.max(0, Math.min(index - half, messages.length - MAX_WINDOW_MESSAGES));
  return messages.slice(start, start + MAX_WINDOW_MESSAGES);
}

/** Adds this user's reaction when absent, removes it when present. */
function toggleReactionList(
  reactions: ReactionSummaryDTO[],
  emoji: string,
  userId: string,
  displayName: string,
): ReactionSummaryDTO[] {
  const mine = reactions.some(
    (reaction) => reaction.emoji === emoji && reaction.users.some((user) => user.id === userId),
  );
  if (mine) {
    return reactions
      .map((reaction) =>
        reaction.emoji !== emoji
          ? reaction
          : {
              ...reaction,
              count: reaction.count - 1,
              users: reaction.users.filter((user) => user.id !== userId),
            },
      )
      .filter((reaction) => reaction.count > 0);
  }
  if (reactions.some((reaction) => reaction.emoji === emoji)) {
    return reactions.map((reaction) =>
      reaction.emoji !== emoji
        ? reaction
        : {
            ...reaction,
            count: reaction.count + 1,
            users: [...reaction.users, { id: userId, displayName }],
          },
    );
  }
  return [...reactions, { emoji, count: 1, users: [{ id: userId, displayName }] }];
}

function upsert(list: MessageDTO[] | undefined, message: MessageDTO): MessageDTO[] {
  const current = list ?? [];
  return sortMessages([
    ...current.filter(
      (item) => item.id !== message.id && item.clientId !== message.clientId,
    ),
    message,
  ]);
}

function statusFromReceipts(receipts: MessageDTO['receipts']): MessageDTO['status'] {
  if (receipts.length === 0) return 'SENT';
  if (receipts.every((receipt) => receipt.state === 'READ')) return 'READ';
  if (receipts.every((receipt) => receipt.state !== 'SENT')) return 'DELIVERED';
  return 'SENT';
}

function sortConversations(conversations: ConversationDTO[]): ConversationDTO[] {
  return [...conversations].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const aTime = a.lastMessageAt ? Date.parse(a.lastMessageAt) : 0;
    const bTime = b.lastMessageAt ? Date.parse(b.lastMessageAt) : 0;
    return bTime - aTime;
  });
}

export const useChatStore = create<ChatState>((set, get) => ({
  userId: null,
  conversations: [],
  archivedConversations: [],
  messages: {},
  hasMore: {},
  hasMoreNewer: {},
  loaded: {},
  activeId: null,
  presence: {},
  typing: {},
  online: false,
  reconnecting: false,
  loadingConversations: false,
  loadingMessages: false,
  error: null,
  sendErrors: {},
  reactionErrors: {},
  editErrors: {},
  pinErrors: {},
  pinnedErrors: {},
  starErrors: {},
  conversationErrors: {},
  pinned: {},
  newerErrors: {},
  queue: [],
  focus: null,
  replyTarget: null,
  editTarget: null,

  startSession: (userId, token, onSessionRevoked) => {
    disconnectRealtime();
    detachVisibilityHandler();
    resetUnreadTracking();
    positions = loadPositions(userId);
    const queue = loadQueue(userId);
    set({
      userId,
      queue,
      online: false,
      reconnecting: false,
      conversations: [],
      archivedConversations: [],
      messages: {},
      hasMore: {},
      hasMoreNewer: {},
      loaded: {},
      activeId: null,
      presence: {},
      typing: {},
      sendErrors: {},
      reactionErrors: {},
      editErrors: {},
      pinErrors: {},
      pinnedErrors: {},
      starErrors: {},
      conversationErrors: {},
      pinned: {},
      newerErrors: {},
      error: null,
      focus: null,
      replyTarget: null,
      editTarget: null,
      loadingMessages: false,
      loadingConversations: false,
    });

    connectRealtime(token, {
      onMessage: (message) => get().receive(message),
      onMessageUpdate: (message) => get().applyMessageUpdate(message),
      onMessageDeleted: (update) => get().applyMessageDeleted(update),
      onMessageRestored: (message) => get().applyMessageRestored(message),
      onMessageStarred: (update) => get().applyStarred(update),
      onReactionUpdated: (update) => get().applyReactionUpdated(update),
      onReceipt: (update) => get().applyReceipt(update),
      onTyping: (update) => get().applyTyping(update),
      onConversation: (conversation) => get().addConversation(conversation),
      onConversationUpdate: (conversation) => get().addConversation(conversation),
      onConversationRemoved: (event) => get().applyConversationRemoved(event.conversationId),
      onStory: (story) => useStoriesStore.getState().applyNew(story),
      onStoryExpired: (event) => useStoriesStore.getState().applyExpired(event),
      onPresence: (update) => get().applyPresence(update),
      onPresenceSnapshot: (entries) => {
        set((state) => {
          const presence = { ...state.presence };
          for (const entry of entries) presence[entry.userId] = entry;
          return { presence };
        });
      },
      onSessionRevoked: () => onSessionRevoked?.(),
      onConnectionChange: (online, reconnecting = false) => {
        const state = get();
        if (state.online === online && state.reconnecting === reconnecting) return;
        const wasOnline = state.online;
        set({ online, reconnecting: online ? false : reconnecting });
        if (online && !wasOnline) {
          void get().loadConversations();
          void flushQueue(set, get);
          void catchUpActive(get);
        }
      },
    });

    const signaling = getSignalingSocket();
    if (signaling) bindCallSocket(userId, signaling);

    // Returning to a hidden tab while a conversation is open counts as reading it.
    visibilityHandler = () => {
      if (document.visibilityState !== 'visible') return;
      const activeId = get().activeId;
      if (activeId) get().markRead(activeId);
    };
    document.addEventListener('visibilitychange', visibilityHandler);

    void get().loadConversations();
  },

  reset: () => {
    resetCallSession();
    useStoriesStore.getState().reset();
    useContactsStore.getState().reset();
    disconnectRealtime();
    detachVisibilityHandler();
    resetUnreadTracking();
    positions = {};
    for (const timer of typingTimers.values()) clearTimeout(timer);
    typingTimers.clear();
    set({
      userId: null,
      conversations: [],
      archivedConversations: [],
      messages: {},
      hasMore: {},
      hasMoreNewer: {},
      loaded: {},
      activeId: null,
      presence: {},
      typing: {},
      online: false,
      reconnecting: false,
      queue: [],
      sendErrors: {},
      reactionErrors: {},
      editErrors: {},
      pinErrors: {},
      pinnedErrors: {},
      starErrors: {},
      conversationErrors: {},
      pinned: {},
      newerErrors: {},
      focus: null,
      replyTarget: null,
      editTarget: null,
      loadingMessages: false,
      loadingConversations: false,
    });
  },

  loadConversations: async () => {
    if (!get().userId) return;
    set({ loadingConversations: true });
    const requestEpoch = unreadEpoch;
    try {
      // Archived chats are fetched too, so the Archived row and its count are
      // right from the first paint. A failed archived read keeps the main list.
      const archivedRequest = api
        .get<{ conversations: ConversationDTO[] }>('/v1/conversations?archived=1')
        .catch(() => ({ conversations: [] as ConversationDTO[] }));
      const [data, archived] = await Promise.all([
        api.get<{ conversations: ConversationDTO[] }>('/v1/conversations'),
        archivedRequest,
      ]);

      // The server owns the totals for everything that happened before this
      // request; replay anything that landed while it was in flight.
      const serverCounts = Object.fromEntries(
        data.conversations.map((conversation) => [
          conversation.id,
          conversation.unreadCount,
        ]),
      );
      const counts = replayUnread(serverCounts, unreadLog, requestEpoch);
      unreadLog = unreadLog.filter((event) => event.epoch > requestEpoch);

      set({
        conversations: sortConversations(
          data.conversations.map((conversation) => ({
            ...conversation,
            unreadCount: counts[conversation.id] ?? conversation.unreadCount,
          })),
        ),
        archivedConversations: sortConversations(archived.conversations),
        loadingConversations: false,
      });
    } catch {
      set({ loadingConversations: false, error: 'Could not load your conversations' });
    }
  },

  closeActive: () => set({ activeId: null, focus: null, replyTarget: null, editTarget: null }),

  select: (conversationId) => {
    focusRequest += 1;
    getChatSocket()?.emit('conversation:join', { conversationId });
    set({ activeId: conversationId, focus: null, replyTarget: null, editTarget: null });
    if (!get().loaded[conversationId]) void get().openThread(conversationId);
    else get().markRead(conversationId);
  },

  loadMessages: async (conversationId, before) => {
    const epoch = ++threadEpoch;
    set({ loadingMessages: true });
    try {
      const query = before ? `?before=${encodeURIComponent(before)}` : '';
      const page = await api.get<MessagePage>(
        `/v1/conversations/${conversationId}/messages${query}`,
      );
      if (epoch !== threadEpoch) {
        // A superseded page must not leave the spinner armed; the request that
        // replaced it owns the flag from here on.
        set({ loadingMessages: false });
        return false;
      }
      set((state) => {
        const merged = before
          ? mergeMessages(state.messages[conversationId] ?? [], page.messages)
          : page.messages;
        // Paging backwards keeps a window ending at what was just read; rows
        // dropped from the newer edge stay reachable through the after cursor.
        const window =
          merged.length > MAX_WINDOW_MESSAGES
            ? merged.slice(0, MAX_WINDOW_MESSAGES)
            : merged;
        return {
          messages: { ...state.messages, [conversationId]: window },
          hasMore: { ...state.hasMore, [conversationId]: page.hasMore },
          hasMoreNewer: {
            ...state.hasMoreNewer,
            [conversationId]: window.length < merged.length,
          },
          // A fresh first page replaces the thread, so an inline forward error
          // from the previous window no longer applies to what is on screen.
          newerErrors: before
            ? state.newerErrors
            : withoutKey(state.newerErrors, conversationId),
          loaded: { ...state.loaded, [conversationId]: true },
          loadingMessages: false,
        };
      });
      if (!before) get().markRead(conversationId);
      return true;
    } catch {
      if (epoch !== threadEpoch) {
        // A superseded page must not leave the spinner armed; the request that
        // replaced it owns the flag from here on.
        set({ loadingMessages: false });
        return false;
      }
      set({ loadingMessages: false, error: 'Could not load messages' });
      return false;
    }
  },

  loadNewer: async (conversationId) => {
    if (get().loadingMessages) return;
    const list = get().messages[conversationId] ?? [];
    // The highest real sequence is the cursor, not the last row: merges can
    // arrive out of order, and optimistic rows carry a placeholder seq of 0.
    const newest = list
      .filter((message) => !message.id.startsWith('temp-'))
      .reduce<MessageDTO | null>(
        (latest, message) =>
          !latest || BigInt(message.seq) > BigInt(latest.seq) ? message : latest,
        null,
      );
    if (!newest) return;

    const epoch = threadEpoch;
    set({ loadingMessages: true });
    try {
      const page = await api.get<MessagePage>(
        `/v1/conversations/${conversationId}/messages?after=${encodeURIComponent(newest.seq)}`,
      );
      if (epoch !== threadEpoch) {
        set({ loadingMessages: false });
        return;
      }
      set((state) => {
        const merged = mergeMessages(state.messages[conversationId] ?? [], page.messages);
        // Paging forwards keeps the window at the newest edge and drops what the
        // reader has scrolled past; the backward cursor is the new first row.
        const window =
          merged.length > MAX_WINDOW_MESSAGES ? merged.slice(-MAX_WINDOW_MESSAGES) : merged;
        return {
          messages: { ...state.messages, [conversationId]: window },
          hasMore: {
            ...state.hasMore,
            [conversationId]:
              window.length < merged.length || (state.hasMore[conversationId] ?? false),
          },
          hasMoreNewer: { ...state.hasMoreNewer, [conversationId]: page.hasMore },
          newerErrors: withoutKey(state.newerErrors, conversationId),
          loadingMessages: false,
        };
      });
    } catch {
      if (epoch !== threadEpoch) {
        set({ loadingMessages: false });
        return;
      }
      // Inline, next to the thread: the retry must not depend on a toast that
      // may already have been dismissed, and the old rows stay untouched.
      set((state) => ({
        loadingMessages: false,
        newerErrors: {
          ...state.newerErrors,
          [conversationId]: 'Could not load newer messages',
        },
      }));
    }
  },

  focusMessage: async (conversationId, messageId, seq, options = {}) => {
    focusRequest += 1;
    const request = focusRequest;

    getChatSocket()?.emit('conversation:join', { conversationId });
    set({
      activeId: conversationId,
      focus: { conversationId, messageId, silent: options.silent },
    });
    get().markRead(conversationId);

    if (
      (get().messages[conversationId] ?? []).some((message) => message.id === messageId)
    ) {
      return;
    }

    let before: string;
    try {
      // `before` is exclusive, so seq + 1 ends the page on the hit itself.
      before = (BigInt(seq) + 1n).toString();
    } catch {
      set({ focus: null });
      return;
    }

    set({ loadingMessages: true });
    try {
      const page = await api.get<MessagePage>(
        `/v1/conversations/${conversationId}/messages?before=${encodeURIComponent(before)}`,
      );
      if (request !== focusRequest) return;

      // A hit can vanish between indexing and the click; leave the thread as it
      // was and drop the pending jump rather than flashing nothing.
      const present = page.messages.some((message) => message.id === messageId);
      if (!present) {
        set({ loadingMessages: false, focus: null });
        return;
      }

      // Merge the page after the hit so newer messages stay reachable; the list
      // pages further forwards from the bottom.
      let newer: MessagePage | null = null;
      try {
        newer = await api.get<MessagePage>(
          `/v1/conversations/${conversationId}/messages?after=${encodeURIComponent(seq)}`,
        );
      } catch {
        newer = null;
      }
      if (request !== focusRequest) return;

      threadEpoch += 1;
      // Two pages arrive at once here; the window stays capped, but centred on
      // the hit so the jump still lands on the row the reader picked.
      const merged = mergeMessages(page.messages, newer?.messages ?? []);
      const window = windowAround(merged, messageId);
      set((state) => ({
        messages: { ...state.messages, [conversationId]: window },
        hasMore: {
          ...state.hasMore,
          [conversationId]: page.hasMore || window[0]?.id !== merged[0]?.id,
        },
        // A failed forward page stays retryable instead of hiding the rest.
        hasMoreNewer: {
          ...state.hasMoreNewer,
          [conversationId]:
            (newer?.hasMore ?? true) ||
            window[window.length - 1]?.id !== merged[merged.length - 1]?.id,
        },
        newerErrors: withoutKey(state.newerErrors, conversationId),
        loaded: { ...state.loaded, [conversationId]: true },
        loadingMessages: false,
      }));
    } catch {
      if (request !== focusRequest) return;
      set({ loadingMessages: false, error: 'Could not open that message' });
    }
  },

  clearFocus: () => set({ focus: null }),

  setReplyTarget: (conversationId, messageId) =>
    set({ replyTarget: { conversationId, messageId }, editTarget: null }),

  clearReplyTarget: () => {
    if (get().replyTarget) set({ replyTarget: null });
  },

  setEditTarget: (conversationId, messageId) =>
    set({ editTarget: { conversationId, messageId }, replyTarget: null }),

  clearEditTarget: () => {
    if (get().editTarget) set({ editTarget: null });
  },

  editMessage: async (messageId, body) => {
    try {
      const result = await api.patch<{ message: MessageDTO }>(`/v1/messages/${messageId}`, {
        body,
      });
      get().applyMessageUpdate(result.message);
      set((state) => ({ editErrors: withoutKey(state.editErrors, messageId) }));
      return true;
    } catch (error) {
      set((state) => ({
        editErrors: {
          ...state.editErrors,
          [messageId]: error instanceof Error ? error.message : 'Could not edit this message',
        },
      }));
      return false;
    }
  },

  loadPinned: async (conversationId) => {
    try {
      const result = await api.get<{ messages: MessageDTO[] }>(
        `/v1/conversations/${conversationId}/pinned`,
      );
      const messages = Array.isArray(result?.messages) ? result.messages : [];
      set((state) => ({
        pinned: { ...state.pinned, [conversationId]: messages },
        pinnedErrors: withoutKey(state.pinnedErrors, conversationId),
      }));
    } catch (error) {
      set((state) => ({
        pinnedErrors: {
          ...state.pinnedErrors,
          [conversationId]:
            error instanceof Error ? error.message : 'Could not load pinned messages',
        },
      }));
    }
  },

  pinMessage: async (messageId, pinned) => {
    try {
      const result = await api.post<{ message: MessageDTO }>(`/v1/messages/${messageId}/pin`, {
        pinned,
      });
      get().applyMessageUpdate(result.message);
      set((state) => ({ pinErrors: withoutKey(state.pinErrors, messageId) }));
      return true;
    } catch (error) {
      set((state) => ({
        pinErrors: {
          ...state.pinErrors,
          [messageId]: error instanceof Error ? error.message : 'Could not pin this message',
        },
      }));
      return false;
    }
  },

  starMessage: async (messageId, starred) => {
    try {
      const result = await api.post<{ message: MessageDTO }>(`/v1/messages/${messageId}/star`, {
        starred,
      });
      get().applyStarred({
        messageId,
        conversationId: result.message.conversationId,
        starred: result.message.starred,
      });
      set((state) => ({ starErrors: withoutKey(state.starErrors, messageId) }));
      return true;
    } catch (error) {
      set((state) => ({
        starErrors: {
          ...state.starErrors,
          [messageId]: error instanceof Error ? error.message : 'Could not star this message',
        },
      }));
      return false;
    }
  },

  applyStarred: (update) => {
    set((state) => {
      const list = state.messages[update.conversationId];
      const messages =
        list?.some((item) => item.id === update.messageId)
          ? {
              ...state.messages,
              [update.conversationId]: list.map((item) =>
                item.id === update.messageId ? { ...item, starred: update.starred } : item,
              ),
            }
          : state.messages;
      const pinnedList = state.pinned[update.conversationId];
      const pinned = pinnedList
        ? {
            ...state.pinned,
            [update.conversationId]: pinnedList.map((item) =>
              item.id === update.messageId ? { ...item, starred: update.starred } : item,
            ),
          }
        : state.pinned;
      return {
        messages,
        pinned,
        starErrors: withoutKey(state.starErrors, update.messageId),
      };
    });
  },

  removeLinkPreview: async (messageId) => {
    try {
      const result = await api.delete<{ message: MessageDTO }>(
        `/v1/messages/${messageId}/link-preview`,
      );
      get().applyMessageUpdate(result.message);
      return true;
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Could not remove the link preview',
      });
      return false;
    }
  },

  openSaved: async () => {
    try {
      const result = await api.post<{ conversation: ConversationDTO }>('/v1/conversations/saved');
      get().addConversation(result.conversation);
      get().select(result.conversation.id);
      return true;
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Could not open Saved messages',
      });
      return false;
    }
  },

  pinConversation: async (conversationId, pinned) => {
    try {
      const result = await api.post<{ conversation: ConversationDTO }>(
        `/v1/conversations/${conversationId}/pin`,
        { pinned },
      );
      get().addConversation(result.conversation);
      set((state) => ({ conversationErrors: withoutKey(state.conversationErrors, conversationId) }));
      return true;
    } catch (error) {
      set((state) => ({
        conversationErrors: {
          ...state.conversationErrors,
          [conversationId]: error instanceof Error ? error.message : 'Could not update this chat',
        },
      }));
      return false;
    }
  },

  archiveConversation: async (conversationId, archived) => {
    try {
      const result = await api.post<{ conversation: ConversationDTO }>(
        `/v1/conversations/${conversationId}/archive`,
        { archived },
      );
      get().addConversation(result.conversation);
      set((state) => ({ conversationErrors: withoutKey(state.conversationErrors, conversationId) }));
      return true;
    } catch (error) {
      set((state) => ({
        conversationErrors: {
          ...state.conversationErrors,
          [conversationId]: error instanceof Error ? error.message : 'Could not update this chat',
        },
      }));
      return false;
    }
  },

  markConversationUnread: async (conversationId) => {
    try {
      const result = await api.post<{ conversation: ConversationDTO }>(
        `/v1/conversations/${conversationId}/unread`,
        { unread: true },
      );
      // The server keeps the mark until the chat is opened again, so the badge
      // returns at once and the list shows it even for an already-read chat.
      const conversation = {
        ...result.conversation,
        unreadCount: Math.max(1, result.conversation.unreadCount),
      };
      set((state) => ({
        conversations: state.conversations.map((item) =>
          item.id === conversationId ? conversation : item,
        ),
        archivedConversations: state.archivedConversations.map((item) =>
          item.id === conversationId ? conversation : item,
        ),
        conversationErrors: withoutKey(state.conversationErrors, conversationId),
      }));
      return true;
    } catch (error) {
      set((state) => ({
        conversationErrors: {
          ...state.conversationErrors,
          [conversationId]: error instanceof Error ? error.message : 'Could not update this chat',
        },
      }));
      return false;
    }
  },

  openThread: async (conversationId) => {
    const saved = positions[conversationId];
    if (!saved) {
      await get().loadMessages(conversationId);
      return;
    }
    await get().focusMessage(conversationId, saved.messageId, saved.seq, { silent: true });
    // The remembered row can be gone (deleted, or the page failed): never leave
    // the thread empty, fall back to opening at the newest row.
    if ((get().messages[conversationId] ?? []).length === 0) {
      await get().loadMessages(conversationId);
    }
  },

  jumpToLatest: async (conversationId) => {
    focusRequest += 1;
    set({ focus: null });
    return get().loadMessages(conversationId);
  },

  savePosition: (conversationId, messageId, seq) => {
    positions = { ...positions, [conversationId]: { messageId, seq } };
    persistPositions(get().userId, positions);
  },

  clearPosition: (conversationId) => {
    // A reader at the newest row has no place to return to; the next open
    // should load the newest page. No-op when nothing was stored, so the scroll
    // handler can call it on every event while pinned without writing storage.
    if (!positions[conversationId]) return;
    const next = { ...positions };
    delete next[conversationId];
    positions = next;
    persistPositions(get().userId, positions);
  },

  send: async (body, attachments = [], options = {}) => {
    const { activeId, userId } = get();
    const trimmed = body.trim();
    if (!activeId || (!trimmed && attachments.length === 0) || !userId) return;

    const viewOnce = Boolean(options.viewOnce && attachments.length === 1);
    const clientId = crypto.randomUUID();
    const kind = attachments[0]?.kind;
    const target = options.replyToId
      ? (get().messages[activeId] ?? []).find((message) => message.id === options.replyToId)
      : undefined;
    const optimistic: MessageDTO = {
      id: `temp-${clientId}`,
      clientId,
      conversationId: activeId,
      seq: '0',
      type: kind ?? 'TEXT',
      body: trimmed || null,
      attachments: attachments.map((attachment) =>
        viewOnce
          ? { ...attachment, viewOnce: true, url: null, thumbnailUrl: null }
          : attachment,
      ),
      viewOnce,
      viewedAt: null,
      encrypted: false,
      sender: {
        id: userId,
        username: '',
        displayName: '',
        avatarUrl: null,
        presence: 'ONLINE',
        lastSeenAt: null,
      },
      replyToId: options.replyToId ?? null,
      replyTo: target
        ? {
            id: target.id,
            seq: target.seq,
            senderId: target.sender?.id ?? null,
            senderName: target.sender?.displayName ?? null,
            type: target.type,
            body: target.deletedForEveryone ? null : target.body,
            deleted: target.deletedForEveryone,
          }
        : null,
      reactions: [],
      createdAt: new Date().toISOString(),
      editedAt: null,
      forwarded: false,
      pinned: false,
      starred: false,
      linkPreviews: [],
      deletedForEveryone: false,
      receipts: [],
      status: 'SENT',
      call: null,
    };

    const input: SendMessageInput = {
      conversationId: activeId,
      clientId,
      type: (kind ?? 'TEXT') as SendMessageInput['type'],
      body: trimmed,
      encrypted: false,
      attachmentIds: attachments.map((attachment) => attachment.id),
      viewOnce,
      ...(options.replyToId ? { replyToId: options.replyToId } : {}),
    };
    const queued: QueueItem = {
      ...input,
      queuedAt: Date.now(),
    };

    // Every send goes through the queue once, then flushes in order. A
    // disconnect before the ack leaves the item at the head for replay.
    set((state) => ({
      messages: {
        ...state.messages,
        [activeId]: upsert(state.messages[activeId], optimistic),
      },
      sendErrors: Object.fromEntries(
        Object.entries(state.sendErrors).filter(([key]) => key !== clientId),
      ),
      queue: upsertQueue(state.queue, queued),
    }));
    persistQueue(userId, get().queue);
    void flushQueue(set, get);
  },

  retry: (clientId) => {
    const { userId, messages } = get();
    const optimistic = Object.values(messages)
      .flat()
      .find((message) => message.clientId === clientId);
    if (!optimistic) return;

    const queued: QueueItem = {
      conversationId: optimistic.conversationId,
      clientId,
      type: optimistic.type as SendMessageInput['type'],
      body: optimistic.body ?? '',
      ...(optimistic.replyToId ? { replyToId: optimistic.replyToId } : {}),
      encrypted: false,
      attachmentIds: optimistic.attachments.map((attachment) => attachment.id),
      viewOnce: optimistic.viewOnce,
      queuedAt: Date.now(),
    };
    set((state) => ({
      queue: upsertQueue(state.queue, queued),
      sendErrors: Object.fromEntries(
        Object.entries(state.sendErrors).filter(([key]) => key !== clientId),
      ),
    }));
    persistQueue(userId, get().queue);
    void flushQueue(set, get);
  },

  deleteMessage: async (messageId, scope) => {
    try {
      const result = await api.delete<{
        conversationId: string;
        messageId: string;
        scope: 'me' | 'everyone';
        message: MessageDTO | null;
      }>(`/v1/messages/${messageId}`, { scope });
      get().applyMessageDeleted({
        ...result,
        deletedBy: get().userId ?? '',
      });
      return true;
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Could not delete this message',
      });
      return false;
    }
  },

  applyMessageDeleted: (update) => {
    set((state) => {
      const list = state.messages[update.conversationId] ?? [];
      const messages =
        update.scope === 'me'
          ? list.filter((message) => message.id !== update.messageId)
          : list.map((message) =>
              message.id === update.messageId
                ? (update.message ?? {
                    ...message,
                    deletedForEveryone: true,
                    body: null,
                    attachments: [],
                  })
                : message,
            );
      const pinnedList = state.pinned[update.conversationId];
      const pinned = pinnedList
        ? {
            ...state.pinned,
            // A tombstone clears its pin; a hidden message leaves the tray too.
            [update.conversationId]: pinnedList.filter(
              (message) => message.id !== update.messageId,
            ),
          }
        : state.pinned;
      return {
        messages: { ...state.messages, [update.conversationId]: messages },
        pinned,
      };
    });
  },

  restoreMessage: async (messageId) => {
    try {
      const result = await api.post<{ message: MessageDTO }>(
        `/v1/messages/${messageId}/restore`,
      );
      get().applyMessageRestored(result.message);
      return true;
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Could not restore this message',
      });
      return false;
    }
  },

  applyMessageRestored: (message) => {
    set((state) => {
      const list = state.messages[message.conversationId] ?? [];
      if (list.some((row) => row.id === message.id)) return {};
      const messages = sortMessages([...list, message]);
      const pinnedList = state.pinned[message.conversationId];
      const pinned =
        message.pinned && pinnedList && !pinnedList.some((row) => row.id === message.id)
          ? { ...state.pinned, [message.conversationId]: [message, ...pinnedList] }
          : state.pinned;
      return {
        messages: { ...state.messages, [message.conversationId]: messages },
        pinned,
      };
    });
  },

  forwardMessage: async (messageId, conversationIds) => {
    try {
      const result = await api.post<{ messages: MessageDTO[] }>(
        `/v1/messages/${messageId}/forward`,
        { conversationIds },
      );
      set((state) => {
        const messages = { ...state.messages };
        for (const message of result.messages) {
          const list = messages[message.conversationId];
          if (!list || list.some((item) => item.id === message.id)) continue;
          messages[message.conversationId] = [...list, message];
        }
        return { messages };
      });
      return { ok: true as const };
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof Error ? error.message : 'Could not forward this message',
      };
    }
  },

  burnAttachment: (messageId, attachmentId) => {
    const openedAt = new Date().toISOString();
    set((state) => ({
      messages: Object.fromEntries(
        Object.entries(state.messages).map(([conversationId, list]) => [
          conversationId,
          list.map((message) =>
            message.id === messageId
              ? {
                  ...message,
                  viewedAt: message.viewedAt ?? openedAt,
                  attachments: message.attachments.map((attachment) =>
                    attachment.id === attachmentId
                      ? { ...attachment, openedAt, url: null, thumbnailUrl: null }
                      : attachment,
                  ),
                }
              : message,
          ),
        ]),
      ),
    }));
  },

  markRead: (conversationId) => {
    // Logged even when the local badge is already zero: a list request that
    // started earlier may still return a stale non-zero count.
    logUnread(conversationId, 'read');
    set((state) => {
      const clear = (conversations: ConversationDTO[]) =>
        conversations.map((conversation) =>
          conversation.id === conversationId
            ? { ...conversation, unreadCount: 0 }
            : conversation,
        );
      return {
        conversations: clear(state.conversations),
        // Reading an archived chat also clears its badge in the archived list.
        archivedConversations: clear(state.archivedConversations),
      };
    });
    getChatSocket()?.emit('message:read', { conversationId });
  },

  receive: (message) => {
    const state = get();
    const conversationId = message.conversationId;
    const isOwn = Boolean(state.userId && message.sender?.id === state.userId);
    // A message from a blocked sender stays collapsed and never raises the badge.
    const isBlocked = Boolean(message.senderBlocked);
    const silent = isOwn || isBlocked;
    const alreadySeen =
      seenMessageIds.has(message.id) ||
      (state.messages[conversationId] ?? []).some(
        (existing) => existing.id === message.id && !existing.id.startsWith('temp-'),
      );
    rememberMessage(message.id);

    const isReading =
      !silent && state.activeId === conversationId && document.visibilityState === 'visible';

    const current =
      state.conversations.find((conversation) => conversation.id === conversationId)
        ?.unreadCount ?? 0;
    const nextCount = nextUnread({ current, isOwn: silent, isReading, alreadySeen });

    if (!silent && !isReading && !alreadySeen) logUnread(conversationId, 'increment');

    // One atomic update: messages, preview/order and the badge always agree.
    set((currentState) => {
      const merged = upsert(currentState.messages[conversationId], message);
      // Live traffic fills the bottom of the window, so an overflow drops the
      // oldest row; that row is now only reachable through the older cursor.
      const trimmed = merged.length > MAX_WINDOW_MESSAGES;
      const applyPreview = (conversations: ConversationDTO[]) =>
        sortConversations(
          conversations.map((conversation) =>
            conversation.id === conversationId
              ? {
                  ...conversation,
                  lastMessageAt: message.createdAt,
                  lastMessage: conversationPreview(message, isBlocked),
                  unreadCount: nextCount,
                }
              : conversation,
          ),
        );
      return {
        messages: {
          ...currentState.messages,
          [conversationId]: trimmed ? merged.slice(-MAX_WINDOW_MESSAGES) : merged,
        },
        hasMore: trimmed
          ? { ...currentState.hasMore, [conversationId]: true }
          : currentState.hasMore,
        // A muted archived chat stays archived; its row in the archived list
        // still gets the new preview and count.
        conversations: applyPreview(currentState.conversations),
        archivedConversations: applyPreview(currentState.archivedConversations),
      };
    });

    if (isOwn) return;

    if (isReading) {
      get().markRead(conversationId);
      return;
    }

    getChatSocket()?.emit('message:delivered', {
      conversationId,
      messageIds: [message.id],
    });
  },

  applyMessageUpdate: (message) => {
    // Only a message already on screen is refreshed; an update for a page that
    // is not loaded would otherwise insert a message into an empty view.
    set((state) => {
      const list = state.messages[message.conversationId];
      const known = list?.some((item) => item.id === message.id) ?? false;
      const pinnedList = state.pinned[message.conversationId];
      // The tray follows the same update: a new pin lands on top, an unpin or
      // tombstone drops the row.
      let pinned = state.pinned;
      if (pinnedList) {
        const keep = message.pinned && !message.deletedForEveryone;
        const exists = pinnedList.some((item) => item.id === message.id);
        pinned = {
          ...state.pinned,
          [message.conversationId]: keep
            ? exists
              ? pinnedList.map((item) =>
                  item.id === message.id ? { ...message, starred: item.starred } : item,
                )
              : [message, ...pinnedList]
            : pinnedList.filter((item) => item.id !== message.id),
        };
      }
      if (!list || !known) return pinned === state.pinned ? {} : { pinned };
      return {
        messages: {
          ...state.messages,
          [message.conversationId]: list.map((item) =>
            // Room updates never carry star state; the reader's own star stays.
            item.id === message.id ? { ...message, starred: item.starred } : item,
          ),
        },
        pinned,
      };
    });
  },

  revealBlockedMessage: async (messageId) => {
    try {
      const result = await api.get<{ message: MessageDTO }>(
        `/v1/messages/${messageId}/reveal`,
      );
      get().applyMessageUpdate(result.message);
      return true;
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : 'Could not show this message',
      });
      return false;
    }
  },

  applyReactionUpdated: (update) => {
    set((state) => {
      const list = state.messages[update.conversationId];
      if (!list?.some((item) => item.id === update.messageId)) return {};
      return {
        messages: {
          ...state.messages,
          [update.conversationId]: list.map((item) =>
            item.id === update.messageId ? { ...item, reactions: update.reactions } : item,
          ),
        },
        reactionErrors: withoutKey(state.reactionErrors, update.messageId),
      };
    });
  },

  toggleReaction: (messageId, emoji, displayName = 'You') => {
    const state = get();
    const userId = state.userId;
    if (!userId) return;

    let conversationId: string | null = null;
    for (const [id, list] of Object.entries(state.messages)) {
      if (list.some((item) => item.id === messageId)) {
        conversationId = id;
        break;
      }
    }
    if (!conversationId) return;
    const targetId = conversationId;

    // Adding and removing are inverses of each other, so the same step undoes
    // the optimistic change when the server refuses, without losing a reaction
    // another reader added while the request was in flight.
    const withToggle = (reactions: ReactionSummaryDTO[]): ReactionSummaryDTO[] =>
      toggleReactionList(reactions, emoji, userId, displayName);

    const apply = (transform: (reactions: ReactionSummaryDTO[]) => ReactionSummaryDTO[]) =>
      set((current) => ({
        messages: {
          ...current.messages,
          [targetId]: (current.messages[targetId] ?? []).map((item) =>
            item.id === messageId
              ? { ...item, reactions: transform(item.reactions) }
              : item,
          ),
        },
        reactionErrors: withoutKey(current.reactionErrors, messageId),
      }));

    const fail = (error: string) => {
      apply(withToggle);
      set((current) => ({
        reactionErrors: { ...current.reactionErrors, [messageId]: error },
      }));
    };

    apply(withToggle);

    const socket = getChatSocket();
    if (!socket?.connected) {
      fail('Reconnect to react');
      return;
    }

    socket.emit('reaction:toggle', { messageId, emoji }, (ack: ReactionToggleAck) => {
      if (!ack?.ok) {
        fail(ack?.error ?? 'Could not save your reaction');
        return;
      }
      if (ack.reactions) {
        const reactions = ack.reactions;
        set((current) => ({
          messages: {
            ...current.messages,
            [targetId]: (current.messages[targetId] ?? []).map((item) =>
              item.id === messageId ? { ...item, reactions } : item,
            ),
          },
          reactionErrors: withoutKey(current.reactionErrors, messageId),
        }));
      }
    });
  },

  applyReceipt: (update) => {
    set((state) => {
      const list = state.messages[update.conversationId] ?? [];
      const ids = new Set(update.messageIds);
      const messages = list.map((message) => {
        if (!ids.has(message.id)) return message;
        const receipts = message.receipts.some(
          (receipt) => receipt.userId === update.userId,
        )
          ? message.receipts.map((receipt) =>
              receipt.userId === update.userId
                ? { ...receipt, state: update.state as ReceiptState }
                : receipt,
            )
          : [
              ...message.receipts,
              { userId: update.userId, state: update.state as ReceiptState },
            ];
        return {
          ...message,
          receipts,
          status:
            message.sender?.id === state.userId
              ? statusFromReceipts(receipts)
              : message.status,
        };
      });
      return { messages: { ...state.messages, [update.conversationId]: messages } };
    });
  },

  applyTyping: (update) => {
    if (update.userId === get().userId) return;
    const key = `${update.conversationId}:${update.userId}`;
    const existing = typingTimers.get(key);
    if (existing) clearTimeout(existing);

    set((state) => {
      const list = state.typing[update.conversationId] ?? [];
      const next = [...list.filter((entry) => entry.userId !== update.userId), update];
      return { typing: { ...state.typing, [update.conversationId]: next } };
    });

    const timeout = setTimeout(
      () => {
        set((state) => ({
          typing: {
            ...state.typing,
            [update.conversationId]: (state.typing[update.conversationId] ?? []).filter(
              (entry) => entry.userId !== update.userId,
            ),
          },
        }));
        typingTimers.delete(key);
      },
      Math.max(1200, update.until - Date.now() + 300),
    );
    typingTimers.set(key, timeout);
  },

  applyPresence: (update) => {
    set((state) => ({ presence: { ...state.presence, [update.userId]: update } }));
  },

  addConversation: (conversation) => {
    getChatSocket()?.emit('conversation:join', { conversationId: conversation.id });
    set((state) => {
      const without = (list: ConversationDTO[]) =>
        list.filter((item) => item.id !== conversation.id);
      if (conversation.archived) {
        // Archiving closes the chat if it is open in this tab as well.
        const active = state.activeId === conversation.id;
        return {
          conversations: without(state.conversations),
          archivedConversations: sortConversations([
            conversation,
            ...without(state.archivedConversations),
          ]),
          ...(active
            ? { activeId: null, focus: null, replyTarget: null, editTarget: null }
            : {}),
        };
      }
      return {
        conversations: sortConversations([conversation, ...without(state.conversations)]),
        archivedConversations: without(state.archivedConversations),
      };
    });
  },

  applyConversationRemoved: (conversationId) => {
    set((state) => {
      const messages = withoutKey(state.messages, conversationId);
      const pinned = withoutKey(state.pinned, conversationId);
      const loaded = withoutKey(state.loaded, conversationId);
      const active = state.activeId === conversationId;
      return {
        conversations: state.conversations.filter((item) => item.id !== conversationId),
        archivedConversations: state.archivedConversations.filter(
          (item) => item.id !== conversationId,
        ),
        messages,
        pinned,
        loaded,
        activeId: active ? null : state.activeId,
        focus: active ? null : state.focus,
        replyTarget: active ? null : state.replyTarget,
        editTarget: active ? null : state.editTarget,
      };
    });
  },

  clearError: () => set({ error: null }),
}));

type Setter = (
  partial: Partial<ChatState> | ((state: ChatState) => Partial<ChatState>),
) => void;
type Getter = () => ChatState;

function settleAck(set: Setter, clientId: string, ack: SendAck): void {
  if (!ack.ok || !ack.message) {
    set((state) => {
      const queue = state.queue.filter((entry) => entry.clientId !== clientId);
      persistQueue(state.userId, queue);
      return {
        queue,
        sendErrors: {
          ...state.sendErrors,
          [clientId]: ack.error ?? 'Message not delivered',
        },
      };
    });
    return;
  }

  const message = ack.message;
  set((state) => {
    const queue = state.queue.filter((entry) => entry.clientId !== clientId);
    persistQueue(state.userId, queue);
    const applyPreview = (conversations: ConversationDTO[]) =>
      sortConversations(
        conversations.map((conversation) =>
          conversation.id === message.conversationId
            ? {
                ...conversation,
                lastMessageAt: message.createdAt,
                lastMessage: conversationPreview(message, Boolean(message.senderBlocked)),
              }
            : conversation,
        ),
      );
    return {
      messages: {
        ...state.messages,
        [message.conversationId]: upsert(state.messages[message.conversationId], message),
      },
      conversations: applyPreview(state.conversations),
      archivedConversations: applyPreview(state.archivedConversations),
      sendErrors: Object.fromEntries(
        Object.entries(state.sendErrors).filter(([key]) => key !== clientId),
      ),
      queue,
    };
  });
}

type ConnectedSocket = NonNullable<ReturnType<typeof getChatSocket>>;
let flushInFlight: Promise<void> | null = null;

/** One send at a time: resolves null when the socket gives no answer in time. */
function emitSend(
  socket: ConnectedSocket,
  input: SendMessageInput,
  timeoutMs = 8_000,
): Promise<SendAck | null> {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      resolve(null);
    }, timeoutMs);
    socket.emit('message:send', input, (ack: SendAck) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(ack);
    });
  });
}

async function flushQueue(set: Setter, get: Getter): Promise<void> {
  if (flushInFlight) return flushInFlight;
  const socket = getChatSocket();
  if (!socket?.connected || get().queue.length === 0) return;

  const run = (async () => {
    let switched = false;
    try {
      for (;;) {
        const item = get().queue[0];
        if (!item) break;
        const current = getChatSocket();
        if (!current?.connected) break;
        if (current !== socket) {
          switched = true;
          break;
        }
        const ack = await emitSend(current, sendInputOf(item));
        if (getChatSocket() !== socket) {
          switched = true;
          break;
        }
        const head = get().queue[0];
        if (!head || head.clientId !== item.clientId) continue;
        // No ack: keep the item at the head for the next connection or retry.
        if (!ack) break;
        settleAck(set, item.clientId, ack);
      }
    } finally {
      flushInFlight = null;
    }
    if (switched && get().queue.length > 0 && getChatSocket()?.connected) {
      void flushQueue(set, get);
    }
  })();
  flushInFlight = run;
  return run;
}

function newestSeq(messages: MessageDTO[]): string | null {
  return messages
    .filter((message) => !message.id.startsWith('temp-'))
    .reduce<string | null>(
      (latest, message) =>
        !latest || BigInt(message.seq) > BigInt(latest) ? message.seq : latest,
      null,
    );
}

/** Fetches pages missed while offline for the open thread, then marks it read. */
async function catchUpActive(get: Getter): Promise<void> {
  const activeId = get().activeId;
  if (!activeId || !get().loaded[activeId]) return;
  if (get().loadingMessages) return;
  if (!newestSeq(get().messages[activeId] ?? [])) return;

  for (let page = 0; page < 10; page += 1) {
    if (!get().online) break;
    const before = newestSeq(get().messages[activeId] ?? []);
    await get().loadNewer(activeId);
    const after = newestSeq(get().messages[activeId] ?? []);
    if (get().newerErrors[activeId]) return;
    if (!get().hasMoreNewer[activeId]) break;
    if (before === after) break;
  }
  if (get().activeId === activeId && get().online) get().markRead(activeId);
}
