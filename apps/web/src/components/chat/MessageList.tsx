import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AttachmentDTO, ConversationDTO, MessageDTO } from '@voidlink/shared';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { formatDay, formatTime } from '../../lib/format';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';
import { Bubble, type DeliveryState } from '../ui/Bubble';
import { Button } from '../ui/Button';
import { GemIcon } from '../ui/GemIcon';
import { Lightbox, type LightboxItem } from './media/Lightbox';
import { MediaMessage } from './media/MediaMessage';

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

function deliveryOf(message: MessageDTO): DeliveryState {
  if (message.id.startsWith('temp-')) return 'sending';
  if (message.status === 'READ') return 'read';
  if (message.status === 'DELIVERED') return 'delivered';
  return 'sent';
}

export function MessageList({ conversation }: { conversation: ConversationDTO }) {
  const messages = useChatStore((state) => state.messages[conversation.id] ?? []);
  const hasMore = useChatStore((state) => state.hasMore[conversation.id] ?? false);
  const loading = useChatStore((state) => state.loadingMessages);
  const loadMessages = useChatStore((state) => state.loadMessages);
  const hasMoreNewer = useChatStore((state) => state.hasMoreNewer[conversation.id] ?? false);
  const newerError = useChatStore((state) => state.newerErrors[conversation.id] ?? null);
  const loadNewer = useChatStore((state) => state.loadNewer);
  const retry = useChatStore((state) => state.retry);
  const sendErrors = useChatStore((state) => state.sendErrors);
  const typing = useChatStore((state) => state.typing[conversation.id] ?? []);
  const me = useAuthStore((state) => state.user);
  const burnAttachment = useChatStore((state) => state.burnAttachment);
  const removeMessage = useChatStore((state) => state.deleteMessage);
  const focus = useChatStore((state) => state.focus);
  const clearFocus = useChatStore((state) => state.clearFocus);
  const [flashId, setFlashId] = useState<string | null>(null);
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
  /** The row at the top of the viewport, and how far down it sits. */
  const anchor = useRef<{ id: string; top: number } | null>(null);

  const readAnchor = (element: HTMLDivElement) => {
    const containerTop = element.getBoundingClientRect().top;
    for (const row of element.querySelectorAll<HTMLElement>('[data-message-id]')) {
      const rect = row.getBoundingClientRect();
      if (rect.bottom - containerTop > 0 && row.dataset.messageId) {
        return { id: row.dataset.messageId, top: rect.top - containerTop };
      }
    }
    return null;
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
    const followed = anchor.current
      ? element.querySelector<HTMLElement>(`[data-message-id="${anchor.current.id}"]`)
      : null;

    if (opening && !focusedId && !hasMoreNewer) {
      element.scrollTop = element.scrollHeight;
    } else if (appended && pinned.current) {
      element.scrollTop = element.scrollHeight;
    } else if (followed && anchor.current && element.getBoundingClientRect().height > 0) {
      const top =
        followed.getBoundingClientRect().top - element.getBoundingClientRect().top;
      element.scrollTop += top - anchor.current.top;
    } else if (shifted && element.scrollHeight !== previous.height) {
      // No layout to measure (jsdom): only the height delta is available.
      element.scrollTop += element.scrollHeight - previous.height;
    }
    pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 160;
    metrics.current = {
      conversationId: conversation.id,
      firstId,
      lastId,
      height: element.scrollHeight,
    };
    anchor.current = readAnchor(element);
  }, [messages, conversation.id, focusedId, hasMoreNewer]);

  useEffect(() => {
    if (!scrollRef.current) return;
    const element = scrollRef.current;
    const nearBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight < 220;
    if (nearBottom) bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, typing.length]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [conversation.id]);

  // Search jump: centre the hit once its row exists, then flash it briefly.
  useEffect(() => {
    if (!focusedId) return;
    const element = scrollRef.current;
    if (!element) return;
    const row = element.querySelector<HTMLElement>(`[data-message-id="${focusedId}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'center' });
    // The centring moved the viewport outside the scroll handler. Re-read the
    // anchor here, or the next layout pass compares against the pre-jump
    // position and scrolls the hit straight back out of view.
    anchor.current = readAnchor(element);
    setFlashId(focusedId);
    clearFocus();
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId(null), 2400);
  }, [focusedId, messages.length, clearFocus]);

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
    pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 160;
    anchor.current = readAnchor(element);
    if (!hasMoreNewer || loading || newerError) return;
    if (pinned.current) void loadNewer(conversation.id);
  };

  let lastDay = '';

  return (
    <div
      ref={scrollRef}
      onScroll={handleScroll}
      // The window corrects the offset itself; the browser's own scroll
      // anchoring would apply the same delta again and overshoot the bottom.
      style={{ overflowAnchor: 'none' }}
      className="min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-6"
      aria-live="polite"
    >
      {hasMore ? (
        <div className="mb-4 flex justify-center">
          <Button
            size="sm"
            variant="ghost"
            loading={loading}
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
            The channel is silent
          </p>
          <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-bone/35">
            Send the first ember. Messages travel instantly and record their delivery state.
          </p>
        </div>
      ) : null}

      <div className="space-y-2.5">
        {messages.map((message) => {
          const day = formatDay(message.createdAt);
          const showDay = day !== lastDay;
          lastDay = day;

          const mine = message.sender?.id === me?.id;
          const error = sendErrors[message.clientId];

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
                  <span className="font-mono text-[0.6rem] uppercase tracking-[0.16em] text-bone/30">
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
                status={deliveryOf(message)}
              >
                {message.deletedForEveryone ? (
                  <span className="italic text-bone/45">This message was deleted</span>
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
                    {message.call ? callLabel(message.call) : 'Call'}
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
                      <span className={cn('block', message.attachments.length > 0 && 'mt-1.5')}>
                        {message.body}
                      </span>
                    ) : null}
                  </>
                )}
              </Bubble>

              {!message.id.startsWith('temp-') && !message.deletedForEveryone ? (
                <div
                  className={cn(
                    'mt-1 flex gap-3 opacity-0 transition-opacity focus-within:opacity-100 group-hover/message:opacity-100',
                    mine ? 'justify-end' : 'justify-start',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => void removeMessage(message.id, 'me')}
                    className="font-mono text-[0.6rem] uppercase tracking-[0.12em] text-bone/40 hover:text-[color:var(--ember)]"
                  >
                    Delete for me
                  </button>
                  {mine ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm('Delete this message for everyone? This cannot be undone.')) {
                          void removeMessage(message.id, 'everyone');
                        }
                      }}
                      className="font-mono text-[0.6rem] uppercase tracking-[0.12em] text-bone/40 hover:text-[color:var(--ember)]"
                    >
                      Delete for everyone
                    </button>
                  ) : null}
                </div>
              ) : null}

              {error ? (
                <div className={cn('mt-1 flex items-center gap-2', mine ? 'justify-end' : 'justify-start')}>
                  <span className="text-[0.65rem] text-[color:var(--ember)]">{error}</span>
                  <button
                    type="button"
                    onClick={() => retry(message.clientId)}
                    className="text-[0.65rem] uppercase tracking-[0.12em] text-[color:var(--titan-gold-300)] underline decoration-dotted"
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
              <p role="alert" className="text-[0.65rem] text-[color:var(--ember)]">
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
          <span className="text-[0.65rem] text-bone/40">
            {typing.map((entry) => entry.displayName).join(', ')}{' '}
            {typing.length === 1 ? 'is' : 'are'} typing…
          </span>
        </div>
      ) : null}

      <div ref={bottomRef} />

      {mediaError ? (
        <div className="sticky bottom-2 mt-3 flex justify-center">
          <p className="border border-[color:rgba(255,107,61,0.4)] bg-[rgba(20,8,10,0.9)] px-3 py-1.5 text-[0.65rem] text-[color:var(--ember)]">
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
  );
}
