import { useRef, useState, type ReactNode } from 'react';
import type { ReactionUserDTO } from '@voidlink/shared';
import { cn } from '../../lib/cn';

export type DeliveryState = 'sending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface BubbleReaction {
  emoji: string;
  count: number;
  users: ReactionUserDTO[];
  /** This reader reacted with the emoji. */
  mine?: boolean;
  onToggle?: () => void;
}

/** A reaction chip: tap toggles it; hover, focus or long-press names who reacted. */
function ReactionChip({ reaction, mine }: { reaction: BubbleReaction; mine: boolean }) {
  const [showWho, setShowWho] = useState(false);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const names = reaction.users.map((user) => user.displayName).join(', ');

  const cancelPress = () => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  };
  const startPress = () => {
    cancelPress();
    pressTimer.current = setTimeout(() => {
      pressTimer.current = null;
      setShowWho(true);
    }, 450);
  };
  const hideWho = () => {
    cancelPress();
    setShowWho(false);
  };

  return (
    <span className="relative inline-flex">
      <button
        type="button"
        title={names}
        aria-label={`${reaction.emoji} ${reaction.count}: ${names}`}
        aria-pressed={mine}
        onClick={() => {
          hideWho();
          reaction.onToggle?.();
        }}
        onPointerDown={startPress}
        onPointerUp={cancelPress}
        onPointerLeave={hideWho}
        onPointerCancel={hideWho}
        onFocus={() => setShowWho(true)}
        onBlur={hideWho}
        onContextMenu={(event) => {
          event.preventDefault();
          setShowWho(true);
        }}
        className={cn(
          'flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-lg border px-2 text-xs transition-colors',
          mine
            ? 'border-[color:var(--titan-gold-500)]/70 bg-[color:rgba(201,162,39,0.14)] text-bone'
            : 'border-[color:var(--hairline)] bg-[color:rgba(13,7,21,0.85)] text-bone/80 hover:border-[color:var(--titan-gold-500)]/50',
        )}
      >
        <span aria-hidden>{reaction.emoji}</span>
        <span className="font-mono text-xs text-bone-dim">{reaction.count}</span>
      </button>
      {showWho ? (
        <span
          role="tooltip"
          className={cn(
            'pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap rounded-[3px] border border-[color:var(--hairline)] bg-[color:rgba(13,7,21,0.95)] px-2 py-1 text-xs text-bone/80 shadow-lg',
            mine ? 'right-0' : 'left-0',
          )}
        >
          {names}
        </span>
      ) : null}
    </span>
  );
}

export interface BubbleProps {
  children: ReactNode;
  mine?: boolean;
  author?: string;
  time?: string;
  /** The text was changed after it was sent; shows "(edited)" next to the time. */
  edited?: boolean;
  /** A copy forwarded from another chat; shows a small label above the content. */
  forwarded?: boolean;
  /** Pinned in this chat; shows a small amber pin marker next to the time. */
  pinned?: boolean;
  /** Starred by the reader; shows a small gold star marker next to the time. */
  starred?: boolean;
  status?: DeliveryState;
  replyTo?: {
    author: string;
    body: string;
    deleted?: boolean;
    /** When set, the quote is a button that jumps to the original message. */
    onClick?: () => void;
  };
  reactions?: BubbleReaction[];
  className?: string;
}

function StatusGlyph({ status }: { status: DeliveryState }) {
  if (status === 'sending') {
    return (
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="animate-spin opacity-60">
        <circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" strokeDasharray="2 2" />
      </svg>
    );
  }

  if (status === 'failed') {
    return (
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
        <circle cx="6" cy="6" r="5" fill="none" stroke="currentColor" />
        <path
          d="M6 3.3v3.3M6 8.5v.3"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (status === 'sent') {
    return (
      <svg width="13" height="12" viewBox="0 0 13 12" aria-hidden>
        <path
          d="M2 6.4 4.6 9 11 2.2"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  const readTint = status === 'read' ? 'var(--titan-gold-300)' : 'currentColor';
  return (
    <svg width="16" height="12" viewBox="0 0 16 12" aria-hidden style={{ color: readTint }}>
      <path
        d="M1 6.4 3.6 9 10 2.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M5.4 6.4 8 9 14.4 2.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={status === 'read' ? 1 : 0.75}
      />
    </svg>
  );
}

export function Bubble({
  children,
  mine = false,
  author,
  time,
  edited = false,
  forwarded = false,
  pinned = false,
  starred = false,
  status = 'sent',
  replyTo,
  reactions,
  className,
}: BubbleProps) {
  const statusLabel: Record<DeliveryState, string> = {
    sending: 'Sending',
    sent: 'Sent',
    delivered: 'Delivered',
    read: 'Read',
    failed: 'Not sent',
  };

  return (
    <div
      className={cn(
        'group flex w-full flex-col gap-1',
        mine ? 'items-end' : 'items-start',
        className,
      )}
    >
      {author && !mine ? (
        <span className="px-1 text-inscribed">{author}</span>
      ) : null}

      <div
        className={cn(
          'max-w-[min(68ch,84%)]',
          mine ? 'bubble-shell-sent' : 'bubble-shell-received',
          mine ? 'bubble-sent-shape' : 'bubble-received-shape',
        )}
      >
        <div
          className={cn(
            'px-3.5 py-2.5',
            mine
              ? 'bubble-fill-sent bubble-sent-shape'
              : 'bubble-fill-received bubble-received-shape',
          )}
        >
          {forwarded ? (
            <p className="mb-1 text-xs font-medium text-bone/65">Forwarded</p>
          ) : null}

          {replyTo ? (
            <div className="mb-2 border-l-2 border-[color:var(--titan-gold-500)]/70 bg-black/20 py-1 pl-2.5">
              {replyTo.onClick ? (
                <button
                  type="button"
                  onClick={replyTo.onClick}
                  title="Jump to the original message"
                  aria-label={`Replied to ${replyTo.author}: jump to the original message`}
                  className="block w-full text-left transition-colors hover:brightness-125"
                >
                  <span className="block text-xs font-medium text-[color:var(--titan-gold-300)]">
                    {replyTo.author}
                  </span>
                  <span
                    className={cn(
                      'line-clamp-2 text-xs text-bone/60',
                      replyTo.deleted && 'italic text-bone/60',
                    )}
                  >
                    {replyTo.body}
                  </span>
                </button>
              ) : (
                <>
                  <p className="text-xs font-medium text-[color:var(--titan-gold-300)]">
                    {replyTo.author}
                  </p>
                  <p className="line-clamp-2 text-xs text-bone/60">{replyTo.body}</p>
                </>
              )}
            </div>
          ) : null}

          <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-bone">
            {children}
          </div>

          <div
            className={cn(
              'mt-1 flex items-center gap-1.5 font-mono text-xs',
              mine ? 'justify-end text-bone/55' : 'text-bone-dim',
            )}
          >
            {pinned ? (
              <span aria-label="Pinned" title="Pinned" className="text-[color:var(--gem-amber)]">
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  aria-hidden
                >
                  <path
                    d="M9 3h6l-1 6 3 2v2H7v-2l3-2-1-6ZM12 13v8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
            ) : null}
            {starred ? (
              <span
                role="img"
                aria-label="Starred"
                title="Starred"
                className="text-[color:var(--titan-gold-300)]"
              >
                <svg width="10" height="10" viewBox="0 0 24 24" aria-hidden>
                  <path
                    d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9L12 3Z"
                    fill="currentColor"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
            ) : null}
            {time ? <time>{time}</time> : null}
            {edited ? <span className="text-bone/60">(edited)</span> : null}
            {mine ? (
              <span
                data-testid="delivery-status"
                title={statusLabel[status]}
                className={cn(
                  'flex items-center gap-1',
                  status === 'failed' && 'text-[color:var(--ember)]',
                )}
              >
                <StatusGlyph status={status} />
                <span className={status === 'failed' ? undefined : 'text-bone/70'}>
                  {statusLabel[status]}
                </span>
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {reactions && reactions.length > 0 ? (
        <div className={cn('flex flex-wrap items-center gap-1', mine ? 'justify-end' : 'justify-start')}>
          {reactions.map((reaction) => (
            <ReactionChip
              key={reaction.emoji}
              reaction={reaction}
              mine={Boolean(reaction.mine)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
