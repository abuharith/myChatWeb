import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  REACTION_EMOJIS,
  type AttachmentDTO,
  type ConversationDTO,
  type MessageDTO,
  type TypingUpdate,
} from '@voidlink/shared';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { copyToClipboard } from '../../lib/clipboard';
import { CHAT_COLUMN_CLASS } from '../../lib/layout';
import { formatDay, formatTime } from '../../lib/format';
import { replyAuthorName, replyBodyPreview } from '../../lib/reply';
import {
  CHAT_ACCENT_VARS,
  CHAT_LOOK_EVENT,
  DEFAULT_CHAT_LOOK,
  readChatLook,
  type ChatLook,
  type ChatLookEventDetail,
} from '../../lib/chatLook';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';
import { Bubble, type DeliveryState } from '../ui/Bubble';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { GemIcon } from '../ui/GemIcon';
import { notify } from '../../store/toast';
import { ForwardDialog } from './ForwardDialog';
import { PinnedTray } from './PinnedTray';
import { Lightbox, type LightboxItem } from './media/Lightbox';
import { MediaMessage } from './media/MediaMessage';
import { MessageActionsMenu, type MessageActionItem, type MessageMenuAnchor } from './MessageActionsMenu';
import { MessageText } from './MessageText';
import { LinkPreviews } from '../ui/LinkPreviews';

function callLabel(call: NonNullable<MessageDTO['call']>): string {
  const noun = call.kind === 'VIDEO' ? 'Video call' : 'Audio call';
  if (call.status === 'RINGING') return `${noun} · ringing`;
  if (call.status === 'ACTIVE') return `${noun} · in progress`;
  if (call.status === 'MISSED') return `Missed ${noun.toLowerCase()}`;
  if (call.status === 'DECLINED') return `${noun} declined`;
  if (call.status === 'BUSY') return `${noun} · busy`;
  if (call.status === 'FAILED') return `${noun} failed`;
  if (call.durationSeconds !== null && call.durationSeconds > 0) {
    const minutes = Math.floor(call.durationSeconds / 60);
    const seconds = call.durationSeconds % 60;
    return `${noun} · ${minutes > 0 ? `${minutes}m ` : ''}${seconds}s`;
  }
  return noun;
}

/**
 * How tall the blank band above the oldest loaded row may grow. It exists so a
 * trim at the very top cannot move the rows a reader is reading, but a reader
 * who parks at the top through a long burst would otherwise collect a band that
 * eats the viewport; past this height the older rows are one click away and the
 * band stops taking more.
 */
export const MAX_TOP_SPACER = 480;

/**
 * Shared stand-ins for a thread with nothing stored yet. The store selectors
 * return these instead of a fresh `[]`, because React compares the snapshot by
 * identity: a new array on every read looks like a changed store and re-renders
 * forever. A cold load of a notification link reaches a thread with no stored
 * rows, which is exactly when that empty read happens.
 */
const NO_MESSAGES: MessageDTO[] = [];
const NO_TYPING: TypingUpdate[] = [];

/**
 * How close to the end counts as "at the newest row": a live message follows a
 * reader inside this band, and the jump pill is unnecessary there. One number,
 * so the layout pass and the scroll handler cannot disagree about the edge.
 */
const PINNED_THRESHOLD = 160;

/** `seq` is the database's `BigInt` sequence carried across the wire as a string. */
function isNewerSeq(seq: string, than: string): boolean {
  return BigInt(seq) > BigInt(than);
}

/**
 * The newest sequence in the window. Optimistic rows have no sequence yet, so
 * they cannot mark where the reader got to and are skipped.
 */
function newestSeq(messages: MessageDTO[]): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const row = messages[index];
    if (row && !row.id.startsWith('temp-')) return row.seq;
  }
  return null;
}

/** One short line for the actions button name and message announcements. */
function messageSummary(message: MessageDTO): string {
  if (message.deletedForEveryone) return 'Deleted message';
  const body = (message.body ?? '').replace(/\s+/g, ' ').trim();
  if (body) return body.length > 48 ? `${body.slice(0, 45)}…` : body;
  if (message.type === 'CALL') return message.call ? callLabel(message.call) : 'Call';
  const kind = message.attachments[0]?.kind;
  if (kind === 'IMAGE') return 'Photo';
  if (kind === 'VIDEO') return 'Video';
  if (kind === 'VOICE' || kind === 'AUDIO') return 'Voice note';
  if (kind === 'FILE') return 'File';
  return 'Message';
}

/** Polite announcement for a new incoming message in the open thread. */
function incomingAnnouncement(message: MessageDTO): string {
  if (message.senderBlocked) return 'New message from a blocked user.';
  const name = message.sender?.displayName ?? 'Someone';
  if (message.type === 'CALL') {
    return `New call from ${name}: ${message.call ? callLabel(message.call) : 'call'}.`;
  }
  const kind = message.attachments[0]?.kind;
  const label =
    kind === 'IMAGE'
      ? 'photo'
      : kind === 'VIDEO'
        ? 'video'
        : kind === 'VOICE' || kind === 'AUDIO'
          ? 'voice note'
          : kind === 'FILE'
            ? 'file'
            : null;
  const body = (message.body ?? '').replace(/\s+/g, ' ').trim();
  if (!body) return label ? `New ${label} from ${name}.` : `New message from ${name}.`;
  const short = body.length > 80 ? `${body.slice(0, 77)}…` : body;
  return `New message from ${name}: ${short}`;
}

function deliveryOf(message: MessageDTO): DeliveryState {
  if (message.id.startsWith('temp-')) return 'sending';
  if (message.status === 'READ') return 'read';
  if (message.status === 'DELIVERED') return 'delivered';
  return 'sent';
}

export function MessageList({ conversation }: { conversation: ConversationDTO }) {
  const messages = useChatStore((state) => state.messages[conversation.id] ?? NO_MESSAGES);
  const hasMore = useChatStore((state) => state.hasMore[conversation.id] ?? false);
  const loading = useChatStore((state) => state.loadingMessages);
  const loadMessages = useChatStore((state) => state.loadMessages);
  const hasMoreNewer = useChatStore(
    (state) => state.hasMoreNewer[conversation.id] ?? false,
  );
  const newerError = useChatStore((state) => state.newerErrors[conversation.id] ?? null);
  const loadNewer = useChatStore((state) => state.loadNewer);
  const jumpToLatest = useChatStore((state) => state.jumpToLatest);
  const savePosition = useChatStore((state) => state.savePosition);
  const clearPosition = useChatStore((state) => state.clearPosition);
  const retry = useChatStore((state) => state.retry);
  const sendErrors = useChatStore((state) => state.sendErrors);
  const typing = useChatStore((state) => state.typing[conversation.id] ?? NO_TYPING);
  const me = useAuthStore((state) => state.user);
  const burnAttachment = useChatStore((state) => state.burnAttachment);
  const revealBlockedMessage = useChatStore((state) => state.revealBlockedMessage);
  const removeMessage = useChatStore((state) => state.deleteMessage);
  const restoreMessage = useChatStore((state) => state.restoreMessage);
  const reactionErrors = useChatStore((state) => state.reactionErrors);
  const editErrors = useChatStore((state) => state.editErrors);
  const pinErrors = useChatStore((state) => state.pinErrors);
  const pinMessage = useChatStore((state) => state.pinMessage);
  const starErrors = useChatStore((state) => state.starErrors);
  const starMessage = useChatStore((state) => state.starMessage);
  const removeLinkPreview = useChatStore((state) => state.removeLinkPreview);
  const toggleReaction = useChatStore((state) => state.toggleReaction);
  const setEditTarget = useChatStore((state) => state.setEditTarget);
  /** The message whose emoji palette is open; null when none is. */
  const [pickerFor, setPickerFor] = useState<string | null>(null);
  /** The message shown in the "Forward to" dialog; null when it is closed. */
  const [forwardFor, setForwardFor] = useState<MessageDTO | null>(null);
  /** The own message asking to be deleted for everyone; null when no dialog is open. */
  const [deleteForEveryone, setDeleteForEveryone] = useState<MessageDTO | null>(null);
  const [deletingForEveryone, setDeletingForEveryone] = useState(false);
  /** The message whose actions menu is open, with where it opened. */
  const [menu, setMenu] = useState<{ messageId: string; anchor: MessageMenuAnchor } | null>(
    null,
  );
  const longPressRef = useRef<{
    timer: ReturnType<typeof setTimeout>;
    x: number;
    y: number;
  } | null>(null);
  const longPressAtRef = useRef(0);
  const focus = useChatStore((state) => state.focus);
  const clearFocus = useChatStore((state) => state.clearFocus);
  const focusMessage = useChatStore((state) => state.focusMessage);
  const setReplyTarget = useChatStore((state) => state.setReplyTarget);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  /**
   * Blank height above the oldest loaded row. When a live message trims a row
   * above a reader who is already at the top of the scroller, there is no
   * scroll offset left to give back, so the rows are held still from above.
   */
  const [topSpacer, setTopSpacer] = useState(0);
  const wasLoading = useRef(false);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusedId = focus?.conversationId === conversation.id ? focus.messageId : null;

  const [lightbox, setLightbox] = useState<
    (LightboxItem & { messageId?: string; attachmentId?: string }) | null
  >(null);
  const [revealingId, setRevealingId] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const showBlockedMessage = async (messageId: string) => {
    setRevealingId(messageId);
    const ok = await revealBlockedMessage(messageId);
    setRevealingId(null);
    if (!ok) notify('Could not show this message.', { tone: 'error' });
  };

  const openViewOnce = async (message: MessageDTO, attachment: AttachmentDTO) => {
    setMediaError(null);
    try {
      const result = await api.post<{ url: string; expiresAt: string }>(
        `/v1/attachments/${attachment.id}/view`,
      );
      setLightbox({
        url: result.url,
        kind: attachment.kind === 'VIDEO' ? 'VIDEO' : 'IMAGE',
        viewOnce: true,
        messageId: message.id,
        attachmentId: attachment.id,
      });
    } catch (error) {
      setMediaError(error instanceof Error ? error.message : 'Could not open this media');
    }
  };

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const metrics = useRef<{
    conversationId: string;
    firstId: string | null;
    lastId: string | null;
    height: number;
  }>({ conversationId: conversation.id, firstId: null, lastId: null, height: 0 });
  /**
   * The rows on screen and how far down each sits. A single row is not enough:
   * a full window drops its oldest row when a live message arrives, and if that
   * row is the one the reader was anchored to, the next visible row has to take
   * over instead of the list falling back to a height guess.
   */
  const anchor = useRef<{ id: string; top: number }[] | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [unseen, setUnseen] = useState(0);
  /**
   * The newest sequence already accounted for. The count is kept from arrivals
   * rather than read back from a remembered row id: a burst that fills the
   * window trims the row the reader last saw, and an id that has left the DOM
   * cannot say how much arrived.
   */
  const countedSeq = useRef<string | null>(null);
  /** Newest sequence already seen, per conversation, for new-message announcements. */
  const announcedSeq = useRef<{ conversationId: string; seq: string } | null>(null);
  const forceBottom = useRef(false);
  const olderButton = useRef<HTMLButtonElement>(null);
  const olderFocus = useRef(false);
  const savedAt = useRef(0);

  // Per-chat look (WP-F F7): accent and wallpaper from this device.
  const [look, setLook] = useState<ChatLook>(() =>
    me?.id ? readChatLook(me.id, conversation.id) : DEFAULT_CHAT_LOOK,
  );
  useEffect(() => {
    if (!me?.id) return;
    setLook(readChatLook(me.id, conversation.id));
    const onLook = (event: Event) => {
      const detail = (event as CustomEvent<ChatLookEventDetail>).detail;
      if (detail?.conversationId === conversation.id) setLook(detail.look);
    };
    window.addEventListener(CHAT_LOOK_EVENT, onLook);
    return () => window.removeEventListener(CHAT_LOOK_EVENT, onLook);
  }, [me?.id, conversation.id]);

  // Jump to first unread (WP-F F7): the unread count at open marks the divider
  // row; the store clears the badge as soon as the chat is read.
  const [initialUnread] = useState(() => conversation.unreadCount);
  const [jumpedUnread, setJumpedUnread] = useState(false);
  const unreadStartId = useMemo(() => {
    if (initialUnread <= 0) return null;
    const incoming = messages.filter(
      (message) => message.sender?.id !== me?.id && !message.senderBlocked,
    );
    const start = incoming[incoming.length - initialUnread];
    return start?.id ?? null;
  }, [messages, initialUnread, me?.id]);
  const jumpToFirstUnread = () => {
    if (!unreadStartId) return;
    const row = scrollRef.current?.querySelector<HTMLElement>(
      `[data-message-id="${unreadStartId}"]`,
    );
    row?.scrollIntoView?.({ block: 'center' });
    setJumpedUnread(true);
  };

  const readAnchor = (element: HTMLDivElement) => {
    const viewport = element.getBoundingClientRect();
    const rows: { id: string; top: number }[] = [];
    for (const row of element.querySelectorAll<HTMLElement>('[data-message-id]')) {
      const rect = row.getBoundingClientRect();
      if (rect.bottom - viewport.top <= 0) continue;
      if (viewport.height > 0 && rect.top - viewport.top >= viewport.height) break;
      if (!row.dataset.messageId) continue;
      rows.push({ id: row.dataset.messageId, top: rect.top - viewport.top });
      if (rows.length >= 12) break;
    }
    return rows.length > 0 ? rows : null;
  };

  // Keep the reader's place as the window slides. A full window moves on both
  // edges at once (a page in, a page out), so the height delta alone does not
  // say where the rows on screen went: follow the row the reader is looking at
  // instead, and move the offset by however far it moved. A forward page is
  // different because the reader is pinned to the newest row, and there the
  // offset follows the new bottom.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const firstId = messages[0]?.id ?? null;
    const lastId = messages[messages.length - 1]?.id ?? null;
    // A new thread starts with no history to anchor to, so the first page must
    // open at its newest row instead of letting the reader fall in at the top.
    const previous =
      metrics.current.conversationId === conversation.id
        ? metrics.current
        : { conversationId: conversation.id, firstId: null, lastId: null, height: 0 };
    if (previous !== metrics.current) {
      anchor.current = null;
      pinned.current = true;
    }
    const opening = previous.firstId === null && messages.length > 0;
    const previousLastStillShown =
      previous.lastId !== null && messages.some((row) => row.id === previous.lastId);
    // A real append keeps the old last row; a page replacement or a trim at the
    // bottom does not, and those must not yank a reader to the bottom.
    const appended =
      previousLastStillShown && lastId !== null && previous.lastId !== lastId;
    const shifted = previous.firstId !== null && previous.firstId !== firstId;
    // Rows arrived above the window (an older page) rather than leaving it (a trim).
    const prepended =
      shifted &&
      previous.firstId !== null &&
      messages.some((row) => row.id === previous.firstId);
    // The first remembered row still in the DOM: normally the row at the top of
    // the viewport, or the next one down when a live message trimmed it away.
    const followed = (anchor.current ?? [])
      .map((entry) => ({
        entry,
        element: element.querySelector<HTMLElement>(`[data-message-id="${entry.id}"]`),
      }))
      .find((candidate) => candidate.element);

    if (forceBottom.current) {
      if (topSpacer > 0) setTopSpacer(0);
      element.scrollTop = element.scrollHeight;
      forceBottom.current = false;
    } else if (opening && !focusedId && !hasMoreNewer) {
      if (topSpacer > 0) setTopSpacer(0);
      element.scrollTop = element.scrollHeight;
    } else if (appended && pinned.current) {
      element.scrollTop = element.scrollHeight;
    } else if (followed?.element && element.getBoundingClientRect().height > 0) {
      const top =
        followed.element.getBoundingClientRect().top - element.getBoundingClientRect().top;
      if (prepended && topSpacer > 0) {
        // Older rows replace the spacer, so the row under the reader must be
        // corrected against where it will sit once the spacer is gone.
        const delta = top - topSpacer - followed.entry.top;
        element.scrollTop = Math.max(0, element.scrollTop + delta);
        setTopSpacer(0);
        pinned.current =
          element.scrollHeight - element.scrollTop - element.clientHeight <
          PINNED_THRESHOLD;
        metrics.current = {
          conversationId: conversation.id,
          firstId,
          lastId,
          height: element.scrollHeight,
        };
        anchor.current = null;
        return;
      }
      const delta = top - followed.entry.top;
      if (delta < 0 && element.scrollTop + delta < 0) {
        // Rows above the reader were trimmed and the scroller is already at its
        // top: give the missing height to a spacer so what is on screen holds.
        const deficit = -(element.scrollTop + delta);
        element.scrollTop = 0;
        const next = Math.min(topSpacer + deficit, MAX_TOP_SPACER);
        if (next > topSpacer) {
          setTopSpacer(next);
          anchor.current = null;
          // The spacer is a second commit; without these the next pass compares
          // against the pre-trim rows and scrolls by the height difference.
          pinned.current =
            element.scrollHeight - element.scrollTop - element.clientHeight <
            PINNED_THRESHOLD;
          // The reader's place moved in this pass even though the rows settle in
          // the next one, so the jump pill must not keep describing the position
          // from before the trim until then.
          setAtBottom((previous) =>
            previous === pinned.current ? previous : pinned.current,
          );
          metrics.current = {
            conversationId: conversation.id,
            firstId,
            lastId,
            height: element.scrollHeight,
          };
          return;
        }
        // The spacer has hit its cap; the rows take the rest of the shift and
        // the snapshot is re-read below so the next trim still has an anchor.
      } else {
        element.scrollTop += delta;
      }
    } else if (shifted && element.scrollHeight !== previous.height) {
      // No layout to measure (jsdom): only the height delta is available.
      element.scrollTop += element.scrollHeight - previous.height;
    }
    pinned.current =
      element.scrollHeight - element.scrollTop - element.clientHeight < PINNED_THRESHOLD;
    setAtBottom((previous) => (previous === pinned.current ? previous : pinned.current));
    metrics.current = {
      conversationId: conversation.id,
      firstId,
      lastId,
      height: element.scrollHeight,
    };
    anchor.current = readAnchor(element);
  }, [messages, conversation.id, focusedId, hasMoreNewer, topSpacer]);

  // Photos, videos and fonts settle after the first paint, and a long thread
  // then grows below the reader. While the reader is pinned to the newest row,
  // follow that growth so the thread stays anchored to the newest message
  // instead of drifting up by however much the media added. A reader who has
  // scrolled away, a jump to an old message, or a mid-history page is left
  // alone.
  useEffect(() => {
    const element = scrollRef.current;
    const content = contentRef.current;
    if (!element || !content || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (!pinned.current || focusedId || hasMoreNewer) return;
      const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
      if (distance > 1) element.scrollTop = element.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [conversation.id, focusedId, hasMoreNewer]);

  // A live message while the reader is scrolled away is announced by the jump
  // pill, not by yanking the viewport; count what arrived since they left.
  useEffect(() => {
    const newest = newestSeq(messages);
    if (newest === null) return;
    const counted = countedSeq.current;
    if (counted === null) {
      countedSeq.current = newest;
      return;
    }
    if (pinned.current) {
      countedSeq.current = newest;
      setUnseen(0);
      return;
    }
    // A page in either direction leaves the newest row where it was; only rows
    // past the sequence already accounted for are arrivals.
    if (!isNewerSeq(newest, counted)) return;
    const arrived = messages.reduce(
      (count, row) =>
        !row.id.startsWith('temp-') &&
        isNewerSeq(row.seq, counted) &&
        // The reader's own send is not news to them: the optimistic row is
        // skipped above, but the server echo replaces it with a real sequence.
        !(me?.id && row.sender?.id === me.id) && !row.senderBlocked
          ? count + 1
          : count,
      0,
    );
    countedSeq.current = newest;
    if (arrived > 0) setUnseen((previous) => previous + arrived);
  }, [messages, me?.id]);

  // A new incoming message in the open thread is announced politely; the page
  // load itself and this account's own sends are not news.
  useEffect(() => {
    const newest = newestSeq(messages);
    if (newest === null) return;
    const previous = announcedSeq.current;
    announcedSeq.current = { conversationId: conversation.id, seq: newest };
    if (!previous || previous.conversationId !== conversation.id) return;
    if (!isNewerSeq(newest, previous.seq)) return;
    const fresh = messages.filter(
      (row) =>
        !row.id.startsWith('temp-') &&
        row.sender?.id !== me?.id &&
        isNewerSeq(row.seq, previous.seq),
    );
    const last = fresh[fresh.length - 1];
    if (last) setAnnouncement(incomingAnnouncement(last));
  }, [messages, conversation.id, me?.id]);

  // What the status line says after a page lands; the scroller itself no longer
  // carries aria-live, so a page does not re-announce every loaded row.
  useEffect(() => {
    if (loading) {
      wasLoading.current = true;
      return;
    }
    if (!wasLoading.current) return;
    wasLoading.current = false;
    setAnnouncement(`${messages.length} messages in this thread`);
  }, [loading, messages.length]);

  // The load-earlier button is disabled while a page is in flight and unmounts
  // when history runs out; either way focus would drop to the page, so hand it
  // to the scroller and keep keyboard paging usable.
  useEffect(() => {
    if (loading || !olderFocus.current) return;
    olderFocus.current = false;
    if (document.activeElement === document.body) scrollRef.current?.focus();
  }, [hasMore, loading]);

  // The typing row changes height without a message update, so the layout pass
  // cannot follow it. Follow the newest row only when the reader is pinned to
  // it: anyone above the pinned band keeps their place, exactly as a live
  // message leaves them.
  useEffect(() => {
    if (!pinned.current) return;
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [typing.length]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [conversation.id]);

  // Search jump: centre the hit once its row exists, then flash it briefly.
  // A silent focus is a restored reading position instead, so it centres
  // without the flash the reader never asked for.
  useEffect(() => {
    if (!focusedId) return;
    const element = scrollRef.current;
    if (!element) return;
    const row = element.querySelector<HTMLElement>(`[data-message-id="${focusedId}"]`);
    if (!row) return;
    const silent = focus?.conversationId === conversation.id && focus.silent;
    row.scrollIntoView({ block: 'center' });
    // The centring moved the viewport outside the scroll handler. Re-read the
    // anchor here, or the next layout pass compares against the pre-jump
    // position and scrolls the hit straight back out of view.
    anchor.current = readAnchor(element);
    clearFocus();
    if (silent) return;
    setFlashId(focusedId);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId(null), 2400);
  }, [focusedId, messages.length, clearFocus, focus, conversation.id]);

  useEffect(
    () => () => {
      if (flashTimer.current) clearTimeout(flashTimer.current);
    },
    [],
  );

  // After a jump the thread can be mid-history; reaching the bottom pages
  // forwards rather than leaving the newer messages unreachable. A failed page
  // waits for the inline retry instead of hammering the endpoint on every
  // scroll event.
  const handleScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    const pinnedNow =
      element.scrollHeight - element.scrollTop - element.clientHeight < PINNED_THRESHOLD;
    pinned.current = pinnedNow;
    setAtBottom((previous) => (previous === pinnedNow ? previous : pinnedNow));
    anchor.current = readAnchor(element);

    // Reaching the newest row means those arrivals have been seen. Mark them
    // counted here, or a reader who jumps back and then scrolls away again is
    // shown the same messages a second time as new.
    if (pinnedNow) {
      countedSeq.current = newestSeq(messages) ?? countedSeq.current;
      setUnseen(0);
    }

    // Remember where the reader is, a few times a second rather than every
    // scroll event; reopening the app lands back on this row. At the newest row
    // there is nowhere to return to, so the entry is dropped instead: the
    // thread reopens at its newest row rather than on a row that may since have
    // been trimmed away.
    if (pinnedNow) {
      clearPosition(conversation.id);
      // Clearing must not inherit the save throttle: a reader who bounces off
      // the bottom and straight back up would otherwise carry no position for
      // up to 400 ms, and a reload in that gap opens at the newest row.
      savedAt.current = 0;
    } else {
      const top = anchor.current?.[0];
      const now = Date.now();
      if (top && now - savedAt.current > 400) {
        savedAt.current = now;
        const message = messages.find((item) => item.id === top.id);
        if (message) savePosition(conversation.id, message.id, message.seq);
      }
    }

    if (!hasMoreNewer || loading || newerError) return;
    if (pinnedNow) void loadNewer(conversation.id);
  };

  const jumpToNewest = () => {
    setUnseen(0);
    setTopSpacer(0);
    if (hasMoreNewer) {
      // Mid-history: the newest rows are not loaded, so a reload is the honest
      // way back; the layout pass then pins the new bottom.
      forceBottom.current = true;
      void jumpToLatest(conversation.id).then((jumped) => {
        // A failed reload leaves the reader where they were; pinning them to the
        // bottom on the next message would be an unrequested jump.
        if (!jumped) forceBottom.current = false;
      });
      return;
    }
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  };

  const cancelLongPress = () => {
    if (longPressRef.current) {
      clearTimeout(longPressRef.current.timer);
      longPressRef.current = null;
    }
  };

  useEffect(() => cancelLongPress, []);

  useEffect(() => {
    setMenu(null);
  }, [conversation.id]);

  useEffect(() => {
    if (!menu) return;
    const row = messages.find((item) => item.id === menu.messageId);
    if (!row || row.deletedForEveryone) setMenu(null);
  }, [messages, menu]);

  const closeMenu = (restoreFocus: boolean) => {
    const trigger = menu?.anchor.trigger ?? null;
    setMenu(null);
    if (restoreFocus && trigger && document.contains(trigger)) {
      window.setTimeout(() => trigger.focus(), 0);
    }
  };

  const startLongPress = (event: ReactPointerEvent<HTMLDivElement>, message: MessageDTO) => {
    if (event.pointerType === 'mouse') return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, textarea, select, audio, video')) return;
    if (message.id.startsWith('temp-') || message.deletedForEveryone || message.senderBlocked)
      return;
    cancelLongPress();
    const x = event.clientX;
    const y = event.clientY;
    const timer = setTimeout(() => {
      longPressRef.current = null;
      longPressAtRef.current = Date.now();
      setPickerFor(null);
      setMenu({ messageId: message.id, anchor: { x, y, align: 'left', trigger: null } });
    }, 500);
    longPressRef.current = { timer, x, y };
  };

  const moveLongPress = (event: ReactPointerEvent<HTMLDivElement>) => {
    const press = longPressRef.current;
    if (!press) return;
    if (Math.abs(event.clientX - press.x) > 10 || Math.abs(event.clientY - press.y) > 10) {
      cancelLongPress();
    }
  };

  const openMenuFromButton = (
    event: ReactMouseEvent<HTMLButtonElement>,
    message: MessageDTO,
  ) => {
    event.stopPropagation();
    const trigger = event.currentTarget;
    const rect = trigger.getBoundingClientRect();
    const mine = message.sender?.id === me?.id;
    setPickerFor(null);
    if (menu?.messageId === message.id) {
      setMenu(null);
      return;
    }
    setMenu({
      messageId: message.id,
      anchor: {
        x: mine ? rect.right : rect.left,
        y: rect.bottom + 4,
        align: mine ? 'right' : 'left',
        trigger,
      },
    });
  };

  const openMenuFromContext = (
    event: ReactMouseEvent<HTMLDivElement>,
    message: MessageDTO,
  ) => {
    event.preventDefault();
    // A touch long-press already opened the menu; the browser's follow-up
    // contextmenu event must not close or move it.
    if (Date.now() - longPressAtRef.current < 1500) return;
    if (menu?.messageId === message.id) return;
    if (message.id.startsWith('temp-') || message.deletedForEveryone || message.senderBlocked)
      return;
    const trigger = event.currentTarget.querySelector<HTMLButtonElement>(
      '[data-message-actions]',
    );
    setPickerFor(null);
    setMenu({
      messageId: message.id,
      anchor: {
        x: event.clientX || 8,
        y: event.clientY || 8,
        align: 'left',
        trigger,
      },
    });
  };

  const menuMessage = menu
    ? messages.find(
        (row) => row.id === menu.messageId && !row.deletedForEveryone && !row.senderBlocked,
      )
    : undefined;
  const menuItems: MessageActionItem[] = [];
  if (menuMessage) {
    const target = menuMessage;
    const mine = target.sender?.id === me?.id;
    const pinnable =
      target.type !== 'SYSTEM' &&
      target.type !== 'CALL' &&
      target.type !== 'STORY_REPLY' &&
      !target.encrypted &&
      !target.viewOnce;
    const copyable = Boolean((target.body ?? '').trim());

    menuItems.push({
      key: 'reply',
      label: 'Reply',
      onSelect: () => setReplyTarget(conversation.id, target.id),
    });
    menuItems.push({
      key: 'react',
      label: 'React',
      onSelect: () => setPickerFor(target.id),
    });
    if (copyable) {
      menuItems.push({
        key: 'copy',
        label: 'Copy',
        onSelect: () => {
          void copyToClipboard(target.body ?? '').then((copied) => {
            if (copied) notify('Message copied.');
            else notify('Could not copy the message.', { tone: 'error' });
          });
        },
      });
    }
    if (pinnable) {
      menuItems.push({
        key: 'forward',
        label: 'Forward',
        onSelect: () => setForwardFor(target),
      });
      menuItems.push({
        key: 'pin',
        label: target.pinned ? 'Unpin' : 'Pin',
        onSelect: () => {
          const next = !target.pinned;
          void pinMessage(target.id, next).then((ok) => {
            if (!ok) return;
            notify(next ? 'Message pinned.' : 'Message unpinned.', {
              action: {
                label: 'Undo',
                onClick: () => void pinMessage(target.id, !next),
              },
            });
          });
        },
      });
      menuItems.push({
        key: 'star',
        label: target.starred ? 'Unstar' : 'Star',
        onSelect: () => {
          const next = !target.starred;
          void starMessage(target.id, next).then((ok) => {
            if (!ok) return;
            notify(next ? 'Message starred.' : 'Message unstarred.', {
              action: {
                label: 'Undo',
                onClick: () => void starMessage(target.id, !next),
              },
            });
          });
        },
      });
    }
    if (mine && target.type === 'TEXT' && !target.encrypted) {
      menuItems.push({
        key: 'edit',
        label: 'Edit',
        onSelect: () => setEditTarget(conversation.id, target.id),
      });
    }
    if (
      mine &&
      target.type === 'TEXT' &&
      !target.encrypted &&
      target.linkPreviews.length > 0
    ) {
      menuItems.push({
        key: 'remove-preview',
        label: 'Remove link preview',
        onSelect: () => {
          void removeLinkPreview(target.id).then((ok) => {
            if (!ok) notify('Could not remove the link preview.', { tone: 'error' });
          });
        },
      });
    }
    menuItems.push({
      key: 'delete-me',
      label: 'Delete for me',
      danger: true,
      onSelect: () => {
        void removeMessage(target.id, 'me').then((ok) => {
          if (!ok) return;
          notify('Message deleted for you.', {
            action: {
              label: 'Undo',
              onClick: () => {
                void restoreMessage(target.id).then((restored) => {
                  if (restored) notify('Message restored.');
                  else notify('Could not restore the message.', { tone: 'error' });
                });
              },
            },
          });
        });
      },
    });
    if (mine) {
      menuItems.push({
        key: 'delete-everyone',
        label: 'Delete for everyone',
        danger: true,
        onSelect: () => setDeleteForEveryone(target),
      });
    }
  }

  const showJump = !atBottom && (unseen > 0 || hasMoreNewer);
  const jumpLabel =
    unseen > 0 ? `${unseen} new message${unseen === 1 ? '' : 's'}` : 'Jump to latest';

  let lastDay = '';

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        aria-hidden
        data-testid="chat-accent"
        className="h-0.5 w-full shrink-0"
        style={{ background: CHAT_ACCENT_VARS[look.accent] }}
      />
      <PinnedTray conversation={conversation} />
      {unreadStartId && !jumpedUnread ? (
        <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center">
          <button
            type="button"
            onClick={jumpToFirstUnread}
            className="pointer-events-auto flex min-h-11 items-center rounded-full border border-[color:rgba(201,162,39,0.5)] bg-[color:rgba(20,14,32,0.96)] px-4 text-xs font-medium text-[color:var(--titan-gold-300)] shadow-glow-gold"
          >
            Jump to first unread{initialUnread > 1 ? ` (${initialUnread})` : ''}
          </button>
        </div>
      ) : null}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        // The window corrects the offset itself; the browser's own scroll
        // anchoring would apply the same delta again and overshoot the bottom.
        style={
          {
            overflowAnchor: 'none',
            '--chat-accent': CHAT_ACCENT_VARS[look.accent],
          } as CSSProperties
        }
        className={cn(
          'min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-4 pb-5 pt-3 md:px-6 md:py-5',
          look.wallpaper !== 'none' && `chat-wallpaper-${look.wallpaper}`,
        )}
        data-testid="message-scroller"
        tabIndex={-1}
      >
        {/* One centred column on wide screens (D4); the scroller itself keeps
            the full width so the scrollbar stays at the pane edge. */}
        <div className={CHAT_COLUMN_CLASS}>
        {topSpacer > 0 ? (
          <div aria-hidden data-testid="top-spacer" style={{ height: topSpacer }} />
        ) : null}

        {hasMore ? (
          <div className="mb-4 flex justify-center">
            <Button
              ref={olderButton}
              size="sm"
              variant="ghost"
              loading={loading}
              onFocus={() => {
                olderFocus.current = true;
              }}
              onClick={() => void loadMessages(conversation.id, messages[0]?.seq)}
            >
              Load earlier messages
            </Button>
          </div>
        ) : null}

        {messages.length === 0 && !loading ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center text-center">
            <GemIcon gem="azure" size={38} socket />
            <p className="mt-4 font-display text-lg font-semibold tracking-[-0.01em] text-bone/85">
              No messages yet
            </p>
            <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-bone/60">
              Say hello, or send a photo, a video or a voice note.
            </p>
            <Button
              className="mt-4"
              size="sm"
              variant="gold"
              onClick={() => {
                const input = document.getElementById('composer-input');
                input?.focus();
              }}
            >
              Write a message
            </Button>
          </div>
        ) : null}

        <div ref={contentRef} className="space-y-2.5">
          {messages.map((message, index) => {
            const day = formatDay(message.createdAt);
            const showDay = day !== lastDay;
            lastDay = day;

            const mine = message.sender?.id === me?.id;
            const error = sendErrors[message.clientId];
            const reactionError = reactionErrors[message.id];

            return (
              <div
                key={message.id}
                data-message-id={message.id}
                data-focused={flashId === message.id ? 'true' : undefined}
                onPointerDown={(event) =>
                  message.senderBlocked ? undefined : startLongPress(event, message)
                }
                onPointerMove={moveLongPress}
                onPointerUp={cancelLongPress}
                onPointerCancel={cancelLongPress}
                onPointerLeave={cancelLongPress}
                onContextMenu={(event) =>
                  message.senderBlocked
                    ? event.preventDefault()
                    : openMenuFromContext(event, message)
                }
                className={cn(
                  'group/message transition-shadow duration-500',
                  message.id.startsWith('temp-') && 'message-enter',
                  flashId === message.id &&
                    'shadow-[0_0_0_1px_rgba(201,162,39,0.55),0_0_18px_rgba(201,162,39,0.12)]',
                )}
              >
                {message.id === unreadStartId ? (
                  <div
                    role="separator"
                    aria-label={`${initialUnread} new ${initialUnread === 1 ? 'message' : 'messages'}`}
                    className="my-3 flex items-center gap-3"
                  >
                    <span className="h-px flex-1 bg-[color:rgba(201,162,39,0.35)]" />
                    <span className="text-xs font-medium text-[color:var(--titan-gold-300)]">
                      {initialUnread} new {initialUnread === 1 ? 'message' : 'messages'}
                    </span>
                    <span className="h-px flex-1 bg-[color:rgba(201,162,39,0.35)]" />
                  </div>
                ) : null}

                {showDay ? (
                  <div
                    className={cn(
                      'flex items-center gap-3',
                      // The first divider needs no air above it: the scroller
                      // padding is all the gap under the chat header.
                      index === 0 ? 'mb-4 mt-0' : 'my-5',
                    )}
                  >
                    <span className="h-px flex-1 bg-[linear-gradient(90deg,transparent,rgba(201,162,39,0.18))]" />
                    <span className="text-xs font-medium text-bone/65">{day}</span>
                    <span className="h-px flex-1 bg-[linear-gradient(90deg,rgba(201,162,39,0.18),transparent)]" />
                  </div>
                ) : null}

                <div className="relative">
                <Bubble
                  mine={mine}
                  author={
                    !mine && conversation.type === 'GROUP'
                      ? message.senderBlocked
                        ? 'Blocked user'
                        : (message.sender?.displayName ?? 'Unknown')
                      : undefined
                  }
                  time={formatTime(message.createdAt)}
                  edited={Boolean(message.editedAt)}
                  forwarded={message.forwarded}
                  pinned={message.pinned}
                  starred={message.starred}
                  status={error ? 'failed' : deliveryOf(message)}
                  replyTo={
                    message.replyTo
                      ? {
                          author: replyAuthorName(message.replyTo),
                          body: replyBodyPreview(message.replyTo),
                          deleted: message.replyTo.deleted,
                          onClick: () =>
                            void focusMessage(
                              conversation.id,
                              message.replyTo!.id,
                              message.replyTo!.seq,
                            ),
                        }
                      : undefined
                  }
                  reactions={message.reactions.map((reaction) => ({
                    emoji: reaction.emoji,
                    count: reaction.count,
                    users: reaction.users,
                    mine: reaction.users.some((user) => user.id === me?.id),
                    onToggle: () => {
                      setPickerFor(null);
                      toggleReaction(message.id, reaction.emoji, me?.displayName);
                    },
                  }))}
                >
                  {message.deletedForEveryone ? (
                    <span className="italic text-bone/60">This message was deleted</span>
                  ) : message.senderBlocked ? (
                    <button
                      type="button"
                      onClick={() => void showBlockedMessage(message.id)}
                      disabled={revealingId === message.id}
                      className="min-h-11 text-left text-sm text-bone/70 underline decoration-dotted underline-offset-4 transition-colors hover:text-bone focus-visible:text-bone disabled:opacity-60"
                    >
                      {revealingId === message.id
                        ? 'Showing message…'
                        : 'Blocked user, tap to show'}
                    </button>
                  ) : message.type === 'CALL' ? (
                    <span className="flex items-center gap-2 text-bone/80">
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        aria-hidden
                      >
                        <path
                          d="M6.5 3.5 9 4l1 4-2 1.5c.8 2.2 2.3 3.7 4.5 4.5L14 12l4 1 .5 2.5c.1.7-.4 1.5-1.2 1.5C9.9 17.9 4.1 12.1 3 7.2c-.1-.8.7-1.3 1.5-1.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                      {message.call ? callLabel(message.call) : 'Call record'}
                    </span>
                  ) : (
                    <>
                      <MediaMessage
                        message={message}
                        onOpen={(url, kind, attachmentId) =>
                          setLightbox({ url, kind, viewOnce: false, attachmentId })
                        }
                        onViewOnce={(attachment) => void openViewOnce(message, attachment)}
                      />
                      {message.body ? (
                        <span
                          className={cn(
                            'block',
                            message.attachments.length > 0 && 'mt-1.5',
                          )}
                        >
                          <MessageText
                            body={message.body}
                            highlight={
                              conversation.type === 'GROUP' && !conversation.saved
                                ? me?.username
                                : undefined
                            }
                          />
                        </span>
                      ) : null}
                      {message.linkPreviews.length > 0 ? (
                        <LinkPreviews previews={message.linkPreviews} />
                      ) : null}
                    </>
                  )}
                </Bubble>

                {/* Sits beside the bubble in the free side of the row, so the
                    button takes no height and leaves no band between messages.
                    Shown on hover or keyboard focus; touch uses a long-press. */}
                {!message.id.startsWith('temp-') &&
                !message.deletedForEveryone &&
                !message.senderBlocked ? (
                  <div
                    className={cn(
                      'pointer-events-none absolute bottom-0',
                      mine ? 'left-0' : 'right-0',
                    )}
                  >
                    <button
                      type="button"
                      data-message-actions={message.id}
                      aria-label={`Message actions for: ${messageSummary(message)}`}
                      aria-haspopup="menu"
                      aria-expanded={menu?.messageId === message.id}
                      title="Message actions"
                      onClick={(event) => openMenuFromButton(event, message)}
                      className={cn(
                        'pointer-events-none flex h-11 w-11 items-center justify-center rounded-full text-bone/60 opacity-0 transition-opacity hover:text-[color:var(--titan-gold-300)] focus-visible:pointer-events-auto focus-visible:opacity-100 group-hover/message:pointer-events-auto group-hover/message:opacity-100',
                        menu?.messageId === message.id &&
                          'pointer-events-auto text-[color:var(--titan-gold-300)] opacity-100',
                      )}
                    >
                      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
                        <circle cx="5" cy="12" r="1.6" fill="currentColor" />
                        <circle cx="12" cy="12" r="1.6" fill="currentColor" />
                        <circle cx="19" cy="12" r="1.6" fill="currentColor" />
                      </svg>
                    </button>
                  </div>
                ) : null}
                </div>

                {reactionError ? (
                  <div className={cn('mt-1', mine ? 'text-right' : 'text-left')}>
                    <span role="alert" className="text-xs text-[color:var(--ember)]">
                      {reactionError}
                    </span>
                  </div>
                ) : null}

                {editErrors[message.id] ? (
                  <div className={cn('mt-1', mine ? 'text-right' : 'text-left')}>
                    <span role="alert" className="text-xs text-[color:var(--ember)]">
                      {editErrors[message.id]}
                    </span>
                  </div>
                ) : null}

                {pinErrors[message.id] ? (
                  <div className={cn('mt-1', mine ? 'text-right' : 'text-left')}>
                    <span role="alert" className="text-xs text-[color:var(--ember)]">
                      {pinErrors[message.id]}
                    </span>
                  </div>
                ) : null}

                {starErrors[message.id] ? (
                  <div className={cn('mt-1', mine ? 'text-right' : 'text-left')}>
                    <span role="alert" className="text-xs text-[color:var(--ember)]">
                      {starErrors[message.id]}
                    </span>
                  </div>
                ) : null}

                {forwardFor?.id === message.id ? (
                  <ForwardDialog
                    conversation={conversation}
                    message={message}
                    onClose={() => setForwardFor(null)}
                    onForwarded={() => {
                      setForwardFor(null);
                      notify('Message forwarded.');
                    }}
                  />
                ) : null}

                {deleteForEveryone?.id === message.id ? (
                  <ConfirmDialog
                    open
                    title="Delete this message for everyone?"
                    description="It is replaced with a short note for every person in this chat. This cannot be undone."
                    confirmLabel="Delete for everyone"
                    danger
                    loading={deletingForEveryone}
                    onClose={() => {
                      if (!deletingForEveryone) setDeleteForEveryone(null);
                    }}
                    onConfirm={() => {
                      const target = deleteForEveryone;
                      setDeletingForEveryone(true);
                      void removeMessage(target.id, 'everyone').then((ok) => {
                        setDeletingForEveryone(false);
                        setDeleteForEveryone(null);
                        if (ok) notify('Message deleted for everyone.');
                      });
                    }}
                  />
                ) : null}

                {pickerFor === message.id ? (
                  <div
                    role="group"
                    aria-label="Pick a reaction"
                    className={cn('mt-1 flex flex-wrap gap-1', mine ? 'justify-end' : 'justify-start')}
                  >
                    {REACTION_EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        aria-label={`React with ${emoji}`}
                        onClick={() => {
                          setPickerFor(null);
                          toggleReaction(message.id, emoji, me?.displayName);
                        }}
                        className="flex h-11 w-11 items-center justify-center rounded-[3px] border border-[color:var(--hairline)] bg-[color:rgba(13,7,21,0.85)] text-base transition-colors hover:border-[color:var(--titan-gold-500)]/60"
                      >
                        <span aria-hidden>{emoji}</span>
                      </button>
                    ))}
                  </div>
                ) : null}

                {error ? (
                  <div
                    className={cn(
                      'mt-1 flex items-center gap-2',
                      mine ? 'justify-end' : 'justify-start',
                    )}
                  >
                    <span role="alert" className="text-xs text-[color:var(--ember)]">
                      {error}
                    </span>
                    <button
                      type="button"
                      onClick={() => retry(message.clientId)}
                      className="inline-flex min-h-11 items-center px-2 text-xs font-medium text-[color:var(--titan-gold-300)] underline decoration-dotted"
                    >
                      Retry
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>

        {hasMoreNewer ? (
          <div className="mt-4 flex flex-col items-center gap-1.5">
            {newerError ? (
              <>
                <p role="alert" className="text-xs text-[color:var(--ember)]">
                  {newerError}
                </p>
                <Button
                  size="sm"
                  variant="ghost"
                  loading={loading}
                  onClick={() => void loadNewer(conversation.id)}
                >
                  Retry
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                loading={loading}
                onClick={() => void loadNewer(conversation.id)}
              >
                Load newer messages
              </Button>
            )}
          </div>
        ) : null}

        {typing.length > 0 ? (
          <div className="mt-4 flex items-center gap-2 px-1">
            <span className="flex items-end gap-1">
              {[0, 1, 2].map((ember) => (
                <span
                  key={ember}
                  className="h-1 w-1 animate-ember-rise rounded-full bg-[color:var(--ember)]"
                  style={{ animationDelay: `${ember * 160}ms` }}
                />
              ))}
            </span>
            <span className="text-xs text-bone/60">
              {typing.map((entry) => entry.displayName).join(', ')}{' '}
              {typing.length === 1 ? 'is' : 'are'} typing…
            </span>
          </div>
        ) : null}

        <div ref={bottomRef} />

        {mediaError ? (
          <div className="sticky bottom-2 mt-3 flex justify-center">
            <p className="border border-[color:rgba(255,107,61,0.4)] bg-[rgba(20,8,10,0.9)] px-3 py-1.5 text-xs text-[color:var(--ember)]">
              {mediaError}
            </p>
          </div>
        ) : null}

        <Lightbox
          item={lightbox}
          onClose={() => setLightbox(null)}
          onBurn={() => {
            if (lightbox?.messageId && lightbox.attachmentId) {
              burnAttachment(lightbox.messageId, lightbox.attachmentId);
            }
          }}
        />
        </div>
      </div>

      {showJump ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center">
          <button
            type="button"
            onClick={jumpToNewest}
            className="pointer-events-auto flex min-h-11 items-center gap-2 rounded-lg border border-[color:rgba(201,162,39,0.5)] bg-[color:rgba(20,14,32,0.96)] px-3.5 py-2 text-xs font-medium text-[color:var(--titan-gold-300)] shadow-glow-gold"
          >
            {jumpLabel}
            <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden>
              <path
                d="M12 5v14M6 13l6 6 6-6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      ) : null}

      {menu && menuMessage ? (
        <MessageActionsMenu
          anchor={menu.anchor}
          items={menuItems}
          onClose={(restoreFocus) => closeMenu(restoreFocus)}
        />
      ) : null}

      {/* The flash and the jump pill already say what happened visually; this
          status line is the only thing a screen reader announces, instead of
          the whole scrollport re-reading a hundred rows on every page. */}
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
