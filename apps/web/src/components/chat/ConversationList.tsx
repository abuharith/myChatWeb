import type { ConversationDTO } from '@voidlink/shared';
import { cn } from '../../lib/cn';
import { formatTime, previewOf } from '../../lib/format';
import { badgeLabel } from '../../lib/unread';
import { useAuthStore } from '../../store/auth';
import { useCallStore } from '../../store/call';
import { useChatStore } from '../../store/chat';
import { useScrollMemory } from '../../hooks/useScrollMemory';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { GemIcon } from '../ui/GemIcon';

function presenceOf(conversation: ConversationDTO, map: ReturnType<typeof useChatStore.getState>['presence']) {
  const peerId = conversation.peer?.id;
  const live = peerId ? map[peerId]?.presence : undefined;
  const fallback = conversation.peer?.presence;
  const value = live ?? fallback ?? 'OFFLINE';
  return value === 'ONLINE' ? 'online' : value === 'AWAY' ? 'away' : value === 'DND' ? 'dnd' : 'offline';
}

export function ConversationList({
  onSearch,
  onNew,
}: {
  onSearch: () => void;
  onNew: () => void;
}) {
  const scrollRef = useScrollMemory<HTMLDivElement>('chats');
  const conversations = useChatStore((state) => state.conversations);
  const presence = useChatStore((state) => state.presence);
  const activeId = useChatStore((state) => state.activeId);
  const select = useChatStore((state) => state.select);
  const loading = useChatStore((state) => state.loadingConversations);
  const online = useChatStore((state) => state.online);
  const groupCalls = useCallStore((state) => state.groupCalls);
  const callPhase = useCallStore((state) => state.phase);

  const me = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);

  return (
    <>
      <div className="flex h-full min-h-0 flex-col bg-[color:rgba(9,5,16,0.72)] backdrop-blur-md">
        {/* profile bar */}
        <header className="flex items-center gap-3 border-b border-[color:var(--hairline)] px-4 py-3.5">
          <Avatar name={me?.displayName ?? 'Void'} src={me?.avatarUrl ?? undefined} size="md" presence="online" gem="gold" />
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-sm tracking-[0.06em] text-bone">
              {me?.displayName ?? 'Unknown'}
            </p>
            <p className="flex items-center gap-1.5 font-mono text-xs text-bone/60">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: online ? 'var(--gem-emerald)' : 'var(--ember)' }}
              />
              {online ? 'online' : 'offline'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            title="Sign out"
            aria-label="Sign out"
            className="-mr-2 flex h-11 w-11 items-center justify-center rounded-full text-bone/60 transition-colors hover:text-[color:var(--titan-gold-300)]"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
              <path
                d="M9 4H5.5v16H9M15 8l4 4-4 4M19 12H9"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </header>

        {/* header row */}
        <div className="flex items-center justify-between px-4 pb-2 pt-4">
          <div>
            <p className="text-inscribed">Channels</p>
            <h2 className="mt-0.5 font-display text-lg tracking-[0.08em] text-bone">Conversations</h2>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onSearch}
              aria-label="Search messages"
              title="Search messages"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-[color:var(--hairline)] text-bone/60 transition-colors hover:border-[color:var(--titan-gold-500)] hover:text-[color:var(--titan-gold-300)]"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
                <circle
                  cx="10.5"
                  cy="10.5"
                  r="6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
                <path
                  d="M15 15l4.5 4.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </button>
            <button
              type="button"
              onClick={onNew}
              aria-label="New conversation"
              title="New conversation"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-[color:var(--hairline)] text-bone/60 transition-colors hover:border-[color:var(--titan-gold-500)] hover:text-[color:var(--titan-gold-300)]"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
                <path
                  d="M12 5v14M5 12h14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>
        </div>

        {/* list */}
        <div
          ref={scrollRef}
          data-testid="conversation-scroller"
          className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-2 pb-4 md:pb-3"
        >
          {loading && conversations.length === 0 ? (
            <div className="space-y-2 px-2 pt-2">
              {[0, 1, 2, 3].map((row) => (
                <div key={row} className="flex animate-pulse items-center gap-3 py-2">
                  <div className="h-10 w-10 rounded-full bg-white/[0.05]" />
                  <div className="flex-1 space-y-2">
                    <div className="h-2.5 w-2/3 rounded bg-white/[0.06]" />
                    <div className="h-2 w-1/2 rounded bg-white/[0.04]" />
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {!loading && conversations.length === 0 ? (
            <div className="mx-2 mt-4 border border-dashed border-[color:var(--hairline)] px-4 py-8 text-center">
              <GemIcon gem="azure" size={30} socket className="mx-auto" />
              <p className="mt-3 font-display text-sm tracking-[0.08em] text-bone/80">
                No conversations yet
              </p>
              <p className="mt-1 text-xs leading-relaxed text-bone/60">
                Start a chat with someone by name or username.
              </p>
              <Button className="mt-4" size="sm" variant="gold" onClick={onNew}>
                Start a chat
              </Button>
            </div>
          ) : null}

          {conversations.map((conversation) => {
            const title = conversation.title ?? conversation.peer?.displayName ?? 'Unknown';
            const last = conversation.lastMessage;
            const isActive = activeId === conversation.id;
            const badge = badgeLabel(conversation.unreadCount);
            // mutedUntil is an ISO time; a mute that has run out stops showing.
            const muted = Boolean(
              conversation.mutedUntil && Date.parse(conversation.mutedUntil) > Date.now(),
            );
            // Joinable from the list itself: a running group call is reported
            // over the socket, so no conversation has to be open to see it.
            const liveCall =
              callPhase === 'idle' && conversation.type === 'GROUP'
                ? Boolean(groupCalls[conversation.id])
                : false;

            return (
              <button
                key={conversation.id}
                type="button"
                onClick={() => select(conversation.id)}
                aria-current={isActive ? 'true' : undefined}
                className={cn(
                  'group relative flex w-full items-center gap-3 px-2.5 py-2.5 text-left transition-colors',
                  isActive
                    ? 'bg-[linear-gradient(90deg,rgba(75,29,122,0.35),rgba(75,29,122,0.05))]'
                    : 'hover:bg-white/[0.03]',
                )}
              >
                {isActive ? (
                  <span
                    aria-hidden
                    className="absolute inset-y-1 left-0 w-[2px] bg-[linear-gradient(180deg,var(--titan-gold-300),var(--titan-gold-700))]"
                  />
                ) : null}

                <Avatar
                  name={title}
                  src={conversation.avatarUrl ?? conversation.peer?.avatarUrl ?? undefined}
                  size="md"
                  gem={conversation.type === 'GROUP' ? 'amber' : 'azure'}
                  presence={conversation.type === 'DIRECT' ? presenceOf(conversation, presence) : undefined}
                />

                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-medium text-bone/85">{title}</span>
                    <span className="shrink-0 text-xs tabular-nums text-bone/60">
                      {last ? formatTime(last.createdAt) : ''}
                    </span>
                  </span>
                  <span className="mt-0.5 flex items-center justify-between gap-2">
                    <span className="truncate text-xs text-bone/60">
                      {last
                        ? previewOf(last.body, last.type, last.senderId === me?.id, last.call)
                        : 'No messages yet'}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {muted ? (
                        <span
                          role="img"
                          aria-label="Muted"
                          title="Muted"
                          className="text-bone/60"
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden>
                            <path
                              d="M6 9a6 6 0 0 1 9.6-4.8M18 10c0 3.6 1.2 5 1.9 5.7H8.5M10 19a2.2 2.2 0 0 0 4 0M4 4l16 16"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.5"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </span>
                      ) : null}
                      {liveCall ? (
                        <span
                          data-testid="call-presence"
                          role="img"
                          aria-label="Group call in progress — open to join"
                          title="A group call is running"
                          className="flex items-center gap-1 rounded-full border border-[color:rgba(52,211,153,0.45)] bg-[rgba(52,211,153,0.12)] px-1.5 py-0.5 font-mono text-xs uppercase tracking-[0.1em] text-[color:var(--gem-emerald)]"
                        >
                          <svg width="9" height="9" viewBox="0 0 24 24" aria-hidden>
                            <path
                              d="M5.5 4.5h3l1.4 3.6-2 1.5a12.5 12.5 0 0 0 6.5 6.5l1.5-2 3.6 1.4v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 3.5 6.7a2 2 0 0 1 2-2.2Z"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.6"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                          Join
                        </span>
                      ) : null}
                      {badge ? (
                        <span
                          aria-label={`${conversation.unreadCount} unread messages`}
                          className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-[color:var(--titan-gold-500)] px-1 font-mono text-xs font-medium text-[#100a02]"
                        >
                          {badge}
                        </span>
                      ) : null}
                    </span>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

    </>
  );
}
