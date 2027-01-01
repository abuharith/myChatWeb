import { useState } from 'react';
import type { ConversationDTO } from '@voidlink/shared';
import { cn } from '../../lib/cn';
import { formatTime, previewOf } from '../../lib/format';
import { badgeLabel } from '../../lib/unread';
import { useAuthStore } from '../../store/auth';
import { useCallStore } from '../../store/call';
import { useChatStore } from '../../store/chat';
import { useScrollMemory } from '../../hooks/useScrollMemory';
import { notify } from '../../store/toast';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { GemIcon } from '../ui/GemIcon';
import { SkeletonRows } from '../ui/Skeleton';
import { InstallPrompt } from '../layout/InstallPrompt';

function presenceOf(conversation: ConversationDTO, map: ReturnType<typeof useChatStore.getState>['presence']) {
  const peerId = conversation.peer?.id;
  const live = peerId ? map[peerId]?.presence : undefined;
  const fallback = conversation.peer?.presence;
  const value = live ?? fallback ?? 'OFFLINE';
  return value === 'ONLINE' ? 'online' : value === 'AWAY' ? 'away' : value === 'DND' ? 'dnd' : 'offline';
}

export function ConversationList({
  onSearch,
  onStarred,
  onNew,
}: {
  onSearch: () => void;
  onStarred: () => void;
  onNew: () => void;
}) {
  const scrollRef = useScrollMemory<HTMLDivElement>('chats');
  const conversations = useChatStore((state) => state.conversations);
  const archivedConversations = useChatStore((state) => state.archivedConversations);
  const openSaved = useChatStore((state) => state.openSaved);
  const [archivedOpen, setArchivedOpen] = useState(false);
  // The saved chat has its own fixed row at the top; it is not listed twice.
  const mainConversations = conversations.filter((conversation) => !conversation.saved);
  const archivedChats = archivedConversations.filter((conversation) => !conversation.saved);
  const savedConversation =
    conversations.find((conversation) => conversation.saved) ??
    archivedConversations.find((conversation) => conversation.saved);
  const openSavedRow = () => {
    if (savedConversation) {
      select(savedConversation.id);
      return;
    }
    void openSaved().then((ok) => {
      if (!ok) notify('Could not open Saved messages.', { tone: 'error' });
    });
  };
  const presence = useChatStore((state) => state.presence);
  const activeId = useChatStore((state) => state.activeId);
  const select = useChatStore((state) => state.select);
  const loading = useChatStore((state) => state.loadingConversations);
  const online = useChatStore((state) => state.online);
  const reconnecting = useChatStore((state) => state.reconnecting);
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
            <p className="truncate text-sm font-medium text-bone">{me?.displayName ?? 'Unknown'}</p>
            <p className="flex items-center gap-1.5 font-mono text-xs text-bone/60">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{
                  background: online
                    ? 'var(--gem-emerald)'
                    : reconnecting
                      ? 'var(--gem-amber)'
                      : 'var(--ember)',
                }}
              />
              {online ? 'online' : reconnecting ? 'reconnecting' : 'offline'}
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
          <h2 className="font-display text-title font-semibold tracking-[-0.01em] text-bone">Chats</h2>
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

        <InstallPrompt />

        {/* list */}
        <div
          ref={scrollRef}
          data-testid="conversation-scroller"
          className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-2 pb-4 md:pb-3"
        >
          {!archivedOpen ? (
            <>
              <button
                type="button"
                onClick={onStarred}
                aria-label="Starred messages"
                className="mb-1 flex min-h-11 w-full items-center gap-3 rounded-lg px-2.5 text-left text-bone/75 transition-colors hover:bg-white/[0.03] hover:text-bone"
              >
                <span
                  aria-hidden
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[color:var(--hairline)] text-[color:var(--titan-gold-300)]"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
                    <path
                      d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9L12 3Z"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
                <span className="flex-1 text-sm font-medium">Starred</span>
              </button>
              <button
                type="button"
                onClick={openSavedRow}
                aria-label="Saved messages"
                className="mb-1 flex min-h-11 w-full items-center gap-3 rounded-lg px-2.5 text-left text-bone/75 transition-colors hover:bg-white/[0.03] hover:text-bone"
              >
                <span
                  aria-hidden
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[color:var(--hairline)] text-bone/60"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
                    <path
                      d="M7 4h10v16l-5-3.5L7 20z"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">Saved messages</span>
                  <span className="block truncate text-xs text-bone/60">
                    {savedConversation?.lastMessage
                      ? previewOf(
                          savedConversation.lastMessage.body,
                          savedConversation.lastMessage.type,
                          false,
                          savedConversation.lastMessage.call,
                        )
                      : 'Notes and files to yourself'}
                  </span>
                </span>
                {savedConversation?.lastMessage ? (
                  <span className="shrink-0 text-xs tabular-nums text-bone/60">
                    {formatTime(savedConversation.lastMessage.createdAt)}
                  </span>
                ) : null}
              </button>
            </>
          ) : null}

          {archivedOpen ? (
            <div className="flex items-center gap-2 px-2 pb-1 pt-1">
              <button
                type="button"
                onClick={() => setArchivedOpen(false)}
                aria-label="Back to chats"
                title="Back to chats"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-bone/60 transition-colors hover:bg-white/[0.03] hover:text-[color:var(--titan-gold-300)]"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
                  <path
                    d="M14 5l-7 7 7 7"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
              <h3 className="font-display text-base font-semibold tracking-[-0.01em] text-bone">
                Archived
              </h3>
              <span className="font-mono text-xs text-bone/60">{archivedChats.length}</span>
            </div>
          ) : archivedChats.length > 0 ? (
            <button
              type="button"
              onClick={() => setArchivedOpen(true)}
              aria-label="Archived chats"
              className="mb-1 flex min-h-11 w-full items-center gap-3 rounded-lg px-2.5 text-left text-bone/75 transition-colors hover:bg-white/[0.03] hover:text-bone"
            >
              <span
                aria-hidden
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[color:var(--hairline)] text-bone/60"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
                  <path
                    d="M4 7h16v3H4zM6 10v9h12v-9M10 14h4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
              <span className="flex-1 text-sm font-medium">Archived</span>
              <span className="font-mono text-xs text-bone/60">{archivedChats.length}</span>
            </button>
          ) : null}

          {loading && !archivedOpen && mainConversations.length === 0 ? (
            <SkeletonRows label="Loading chats" rows={4} />
          ) : null}

          {archivedOpen && archivedChats.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-bone/60">No archived chats</p>
          ) : null}

          {!archivedOpen && !loading && mainConversations.length === 0 ? (
            <div className="surface mx-2 mt-4 px-4 py-8 text-center">
              <GemIcon gem="azure" size={30} socket className="mx-auto" />
              <p className="mt-3 font-display text-base font-semibold tracking-[-0.01em] text-bone/85">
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

          {(archivedOpen ? archivedChats : mainConversations).map((conversation) => {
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
                    <span className="flex min-w-0 items-center gap-1.5">
                      {conversation.pinned ? (
                        <span
                          role="img"
                          aria-label="Pinned"
                          title="Pinned"
                          className="shrink-0 text-[color:var(--titan-gold-300)]"
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden>
                            <path
                              d="M9 4h6l-1 6 3 3v2H7v-2l3-3zM12 15v5"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.6"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </span>
                      ) : null}
                      <span className="truncate text-sm font-medium text-bone/85">{title}</span>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-bone/60">
                      {last ? formatTime(last.createdAt) : ''}
                    </span>
                  </span>
                  <span className="mt-0.5 flex items-center justify-between gap-2">
                    <span className="truncate text-xs text-bone/60">
                      {last
                        ? last.blockedSender
                          ? 'Blocked user'
                          : previewOf(last.body, last.type, last.senderId === me?.id, last.call)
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
                          className="flex items-center gap-1 rounded-full border border-[color:rgba(52,211,153,0.45)] bg-[rgba(52,211,153,0.12)] px-2 py-0.5 text-xs font-medium text-[color:var(--gem-emerald)]"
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
