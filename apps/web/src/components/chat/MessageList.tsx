import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  REACTION_EMOJIS,
  type AttachmentDTO,
  type ConversationDTO,
  type MessageDTO,
  type TypingUpdate,
} from '@voidlink/shared';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatDay, formatTime } from '../../lib/format';
import { replyAuthorName, replyBodyPreview } from '../../lib/reply';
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
import { MessageText } from './MessageText';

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
  const removeMessage = useChatStore((state) => state.deleteMessage);
  const reactionErrors = useChatStore((state) => state.reactionErrors);
  const editErrors = useChatStore((state) => state.editErrors);
  const pinErrors = useChatStore((state) => state.pinErrors);
  const pinMessage = useChatStore((state) => state.pinMessage);
  const toggleReaction = useChatStore((state) => state.toggleReaction);
  const editTargetId = useChatStore((state) =>
    state.editTarget?.conversationId === conversation.id
      ? state.editTarget.messageId
      : null,
  );
  const setEditTarget = useChatStore((state) => state.setEditTarget);
  /** The message whose emoji palette is open; null when none is. */
  const [pickerFor, setPickerFor] = useState<string | null>(null);
  /** The message shown in the "Forward to" dialog; null when it is closed. */
  const [forwardFor, setForwardFor] = useState<MessageDTO | null>(null);
  /** The own message asking to be deleted for everyone; null when no dialog is open. */
  const [deleteForEveryone, setDeleteForEveryone] = useState<MessageDTO | null>(null);
  const [deletingForEveryone, setDeletingForEveryone] = useState(false);
  const focus = useChatStore((state) => state.focus);
  const clearFocus = useChatStore((state) => state.clearFocus);
  const focusMessage = useChatStore((state) => state.focusMessage);
  const replyTargetId = useChatStore((state) =>
    state.replyTarget?.conversationId === conversation.id
      ? state.replyTarget.messageId
      : null,
  );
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
  const [mediaError, setMediaError] = useState<string | null>(null);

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
  const forceBottom = useRef(false);
  const olderButton = useRef<HTMLButtonElement>(null);
  const olderFocus = useRef(false);
  const savedAt = useRef(0);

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
        !(me?.id && row.sender?.id === me.id)
          ? count + 1
          : count,
      0,
    );
    countedSeq.current = newest;
    if (arrived > 0) setUnseen((previous) => previous + arrived);
  }, [messages, me?.id]);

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

  const showJump = !atBottom && (unseen > 0 || hasMoreNewer);
  const jumpLabel =
    unseen > 0 ? `${unseen} new message${unseen === 1 ? '' : 's'}` : 'Jump to latest';

  let lastDay = '';

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <PinnedTray conversation={conversation} />
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        // The window corrects the offset itself; the browser's own scroll
        // anchoring would apply the same delta again and overshoot the bottom.
        style={{ overflowAnchor: 'none' }}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-6"
        data-testid="message-scroller"
        tabIndex={-1}
      >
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
            <p className="mt-4 font-display text-lg tracking-[0.08em] text-bone/80">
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

        <div className="space-y-2.5">
          {messages.map((message) => {
            const day = formatDay(message.createdAt);
            const showDay = day !== lastDay;
            lastDay = day;

            const mine = message.sender?.id === me?.id;
            const error = sendErrors[message.clientId];
            const reactionError = reactionErrors[message.id];
            const pinnable =
              message.type !== 'SYSTEM' &&
              message.type !== 'CALL' &&
              message.type !== 'STORY_REPLY' &&
              !message.encrypted &&
              !message.viewOnce;

            return (
              <div
                key={message.id}
                data-message-id={message.id}
                data-focused={flashId === message.id ? 'true' : undefined}
                className={cn(
                  'group/message transition-shadow duration-500',
                  flashId === message.id &&
                    'shadow-[0_0_0_1px_rgba(201,162,39,0.55),0_0_18px_rgba(201,162,39,0.12)]',
                )}
              >
                {showDay ? (
                  <div className="my-5 flex items-center gap-3">
                    <span className="h-px flex-1 bg-[linear-gradient(90deg,transparent,rgba(201,162,39,0.18))]" />
                    <span className="font-mono text-xs uppercase tracking-[0.16em] text-bone/60">
                      {day}
                    </span>
                    <span className="h-px flex-1 bg-[linear-gradient(90deg,rgba(201,162,39,0.18),transparent)]" />
                  </div>
                ) : null}

                <Bubble
                  mine={mine}
                  author={
                    !mine && conversation.type === 'GROUP'
                      ? (message.sender?.displayName ?? 'Unknown')
                      : undefined
                  }
                  time={formatTime(message.createdAt)}
                  edited={Boolean(message.editedAt)}
                  forwarded={message.forwarded}
                  pinned={message.pinned}
                  status={deliveryOf(message)}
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
                          <MessageText body={message.body} />
                        </span>
                      ) : null}
                    </>
                  )}
                </Bubble>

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

                {!message.id.startsWith('temp-') && !message.deletedForEveryone ? (
                  <div
                    className={cn(
                      'mt-1 flex items-center gap-3 opacity-0 transition-opacity focus-within:opacity-100 group-hover/message:opacity-100',
                      mine ? 'justify-end' : 'justify-start',
                    )}
                  >
                    <button
                      type="button"
                      aria-expanded={pickerFor === message.id}
                      onClick={() =>
                        setPickerFor((open) => (open === message.id ? null : message.id))
                      }
                      className={cn(
                        'font-mono text-xs uppercase tracking-[0.12em] hover:text-[color:var(--titan-gold-300)]',
                        pickerFor === message.id
                          ? 'text-[color:var(--titan-gold-300)]'
                          : 'text-bone/60',
                      )}
                    >
                      React
                    </button>
                    {mine && message.type === 'TEXT' && !message.encrypted ? (
                      <button
                        type="button"
                        aria-pressed={editTargetId === message.id}
                        onClick={() => setEditTarget(conversation.id, message.id)}
                        className={cn(
                          'font-mono text-xs uppercase tracking-[0.12em] hover:text-[color:var(--titan-gold-300)]',
                          editTargetId === message.id
                            ? 'text-[color:var(--titan-gold-300)]'
                            : 'text-bone/60',
                        )}
                      >
                        Edit
                      </button>
                    ) : null}
                    <button
                      type="button"
                      aria-pressed={replyTargetId === message.id}
                      onClick={() => setReplyTarget(conversation.id, message.id)}
                      className={cn(
                        'font-mono text-xs uppercase tracking-[0.12em] hover:text-[color:var(--titan-gold-300)]',
                        replyTargetId === message.id ? 'text-[color:var(--titan-gold-300)]' : 'text-bone/60',
                      )}
                    >
                      Reply
                    </button>
                    {pinnable ? (
                      <button
                        type="button"
                        onClick={() => setForwardFor(message)}
                        className="font-mono text-xs uppercase tracking-[0.12em] text-bone/60 hover:text-[color:var(--titan-gold-300)]"
                      >
                        Forward
                      </button>
                    ) : null}
                    {pinnable ? (
                      <button
                        type="button"
                        onClick={() => {
                          const next = !message.pinned;
                          void pinMessage(message.id, next).then((ok) => {
                            if (!ok) return;
                            notify(next ? 'Message pinned.' : 'Message unpinned.', {
                              action: {
                                label: 'Undo',
                                onClick: () => void pinMessage(message.id, !next),
                              },
                            });
                          });
                        }}
                        className={cn(
                          'font-mono text-xs uppercase tracking-[0.12em] hover:text-[color:var(--titan-gold-300)]',
                          message.pinned
                            ? 'text-[color:var(--gem-amber)]'
                            : 'text-bone/60',
                        )}
                      >
                        {message.pinned ? 'Unpin' : 'Pin'}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => {
                        void removeMessage(message.id, 'me').then((ok) => {
                          if (ok) notify('Message deleted for you.');
                        });
                      }}
                      className="font-mono text-xs uppercase tracking-[0.12em] text-bone/60 hover:text-[color:var(--ember)]"
                    >
                      Delete for me
                    </button>
                    {mine ? (
                      <button
                        type="button"
                        onClick={() => setDeleteForEveryone(message)}
                        className="font-mono text-xs uppercase tracking-[0.12em] text-bone/60 hover:text-[color:var(--ember)]"
                      >
                        Delete for everyone
                      </button>
                    ) : null}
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
                        className="rounded-[3px] border border-[color:var(--hairline)] bg-[color:rgba(13,7,21,0.85)] px-1.5 py-0.5 text-sm transition-colors hover:border-[color:var(--titan-gold-500)]/60"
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
                    <span className="text-xs text-[color:var(--ember)]">
                      {error}
                    </span>
                    <button
                      type="button"
                      onClick={() => retry(message.clientId)}
                      className="text-xs uppercase tracking-[0.12em] text-[color:var(--titan-gold-300)] underline decoration-dotted"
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

      {showJump ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center">
          <button
            type="button"
            onClick={jumpToNewest}
            className="pointer-events-auto flex items-center gap-2 border border-[color:rgba(201,162,39,0.5)] bg-[color:rgba(20,14,32,0.94)] px-3.5 py-2 font-mono text-xs uppercase tracking-[0.12em] text-[color:var(--titan-gold-300)] shadow-glow-gold"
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

      {/* The flash and the jump pill already say what happened visually; this
          status line is the only thing a screen reader announces, instead of
          the whole scrollport re-reading a hundred rows on every page. */}
      <p className="sr-only" role="status">
        {announcement}
      </p>
    </div>
  );
}
