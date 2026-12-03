import { useEffect, useState } from 'react';
import type { ActiveCallDTO, CallDTO } from '@voidlink/shared';
import { api } from '../lib/api';
import { cn } from '../lib/cn';
import { useAuthStore } from '../store/auth';
import { useChatStore } from '../store/chat';
import { ConversationList } from '../components/chat/ConversationList';
import { MessageList } from '../components/chat/MessageList';
import { Composer } from '../components/chat/Composer';
import { PeerPanel } from '../components/chat/PeerPanel';
import { Avatar } from '../components/ui/Avatar';
import { GemIcon } from '../components/ui/GemIcon';
import { formatLastSeen } from '../lib/format';
import { useChatStore as useChat } from '../store/chat';
import { useCallStore } from '../store/call';

function ChatHeader() {
  const conversation = useChat((state) =>
    state.conversations.find((item) => item.id === state.activeId),
  );
  const presence = useChat((state) => state.presence);
  const closeActive = useChat((state) => state.closeActive);
  const online = useChat((state) => state.online);
  const startCall = useCallStore((state) => state.start);
  const joinExisting = useCallStore((state) => state.joinExisting);
  const callPhase = useCallStore((state) => state.phase);
  const callNotice = useCallStore((state) => state.notice);
  const [inProgress, setInProgress] = useState<CallDTO | null>(null);
  const groupConversationId = conversation?.type === 'GROUP' ? conversation.id : null;

  // A running call has no ring left to catch: a tab that was closed during it,
  // reloaded, or opened on another device has to ask the server what it can
  // still join. Refetched when the call ends so a later call is not missed, and
  // slowly while the conversation is open in case this tab missed the ring.
  useEffect(() => {
    if (!groupConversationId) {
      setInProgress(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      if (useCallStore.getState().phase !== 'idle') {
        if (!cancelled) setInProgress(null);
        return;
      }
      try {
        const result = await api.get<ActiveCallDTO>(
          `/v1/conversations/${groupConversationId}/active-call`,
        );
        if (!cancelled) setInProgress(result.call);
      } catch {
        if (!cancelled) setInProgress(null);
      }
    };
    void load();
    const timer = setInterval(() => void load(), 15_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [groupConversationId, callPhase]);

  if (!conversation) return null;

  const peer = conversation.peer;
  const title = conversation.title ?? peer?.displayName ?? 'Unknown';
  const status = peer ? (presence[peer.id]?.presence ?? peer.presence) : undefined;
  const lastSeen = peer ? (presence[peer.id]?.lastSeenAt ?? peer.lastSeenAt) : null;
  const isGroup = conversation.type === 'GROUP';
  // Direct calls use the peer connection; groups use the LiveKit room. Both are
  // available from here now, so the buttons no longer differ in enablement.
  const canCall = callPhase === 'idle';

  return (
    <header className="flex items-center gap-3 border-b border-[color:var(--hairline)] bg-[color:rgba(9,5,16,0.72)] px-3 py-3 backdrop-blur-md md:px-5">
      <button
        type="button"
        onClick={closeActive}
        aria-label="Back to conversations"
        className="flex h-8 w-8 items-center justify-center text-bone/50 transition-colors hover:text-bone md:hidden"
      >
        <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden>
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

      <Avatar
        name={title}
        src={conversation.avatarUrl ?? peer?.avatarUrl ?? undefined}
        size="md"
        gem={isGroup ? 'amber' : 'violet'}
        presence={
          !isGroup && status === 'ONLINE'
            ? 'online'
            : !isGroup && status === 'AWAY'
              ? 'away'
              : !isGroup && status === 'DND'
                ? 'dnd'
                : !isGroup
                  ? 'offline'
                  : undefined
        }
      />

      <div className="min-w-0 flex-1">
        <h1 className="truncate font-display text-base tracking-[0.05em] text-bone">
          {title}
        </h1>
        <p className="truncate font-mono text-[0.62rem] text-bone/40">
          {isGroup
            ? `${conversation.participants.length} titans`
            : status === 'ONLINE'
              ? 'online'
              : lastSeen
                ? `seen ${formatLastSeen(lastSeen)}`
                : 'offline'}
          {!online ? ' · reconnecting…' : ''}
        </p>
      </div>

      <div className="flex items-center gap-1">
        {callNotice && callNotice.conversationId === conversation.id ? (
          <p
            role="status"
            data-testid="call-notice"
            className="max-w-[15rem] text-right text-[0.62rem] leading-snug text-[color:var(--titan-gold-300)]"
          >
            {callNotice.text}
          </p>
        ) : null}
        {isGroup && inProgress ? (
          <button
            type="button"
            onClick={() => void joinExisting(inProgress)}
            data-testid="join-group-call"
            title="Join the call in progress"
            aria-label="Join the group call"
            className="flex h-9 items-center gap-1.5 rounded-full border border-[color:rgba(52,211,153,0.45)] bg-[rgba(52,211,153,0.12)] px-3 font-mono text-[0.6rem] uppercase tracking-[0.12em] text-[color:var(--gem-emerald)] transition-colors hover:brightness-110"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden>
              <path
                d="M5.5 4.5h3l1.4 3.6-2 1.5a12.5 12.5 0 0 0 6.5 6.5l1.5-2 3.6 1.4v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 3.5 6.7a2 2 0 0 1 2-2.2Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Join
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() =>
                void startCall(conversation.id, 'AUDIO', isGroup ? 'GROUP' : 'DIRECT')
              }
              disabled={!canCall}
              title={isGroup ? 'Start a group voice call' : 'Start a voice call'}
              aria-label={isGroup ? 'Start a group voice call' : 'Start a voice call'}
              className="flex h-9 w-9 items-center justify-center rounded-full text-bone/55 transition-colors hover:bg-white/[0.05] hover:text-[color:var(--titan-gold-300)] disabled:pointer-events-none disabled:text-bone/20"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden>
                <path
                  d="M5.5 4.5h3l1.4 3.6-2 1.5a12.5 12.5 0 0 0 6.5 6.5l1.5-2 3.6 1.4v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 3.5 6.7a2 2 0 0 1 2-2.2Z"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <button
              type="button"
              onClick={() =>
                void startCall(conversation.id, 'VIDEO', isGroup ? 'GROUP' : 'DIRECT')
              }
              disabled={!canCall}
              title={isGroup ? 'Start a group video call' : 'Start a video call'}
              aria-label={isGroup ? 'Start a group video call' : 'Start a video call'}
              className="flex h-9 w-9 items-center justify-center rounded-full text-bone/55 transition-colors hover:bg-white/[0.05] hover:text-[color:var(--titan-gold-300)] disabled:pointer-events-none disabled:text-bone/20"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
                <path
                  d="M3.5 7.5h9v9h-9zM12.5 10.5l5-3v9l-5-3"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </>
        )}
        <span className="hidden items-center gap-1.5 border border-[color:var(--hairline)] px-2 py-1 font-mono text-[0.55rem] uppercase tracking-[0.12em] text-bone/30 sm:flex">
          <GemIcon gem="emerald" size={9} active /> live
        </span>
      </div>
    </header>
  );
}

function EmptyChannel() {
  const me = useAuthStore((state) => state.user);
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
      <div className="relative">
        <div
          aria-hidden
          className="absolute inset-0 -z-10 blur-2xl"
          style={{
            background: 'radial-gradient(circle, rgba(155,92,255,0.22), transparent 70%)',
          }}
        />
        <GemIcon gem="violet" size={54} socket active />
      </div>
      <h2 className="mt-6 font-display text-xl tracking-[0.1em] text-bone/85">
        Choose a channel, {me?.displayName.split(' ')[0] ?? 'titan'}
      </h2>
      <p className="mt-2 max-w-sm text-sm leading-relaxed text-bone/40">
        Every link is a thread in the dark. Select a conversation, or open a new one with
        the <span className="text-[color:var(--titan-gold-300)]">+</span> in the channel
        list.
      </p>
      <p className="mt-6 font-mono text-[0.6rem] uppercase tracking-[0.18em] text-bone/25">
        typing · presence · read receipts are live
      </p>
    </div>
  );
}

export function ChatsScreen() {
  const activeId = useChatStore((state) => state.activeId);
  const conversation = useChatStore((state) =>
    state.conversations.find((item) => item.id === state.activeId),
  );

  return (
    <div className="flex h-full min-h-0 w-full">
      <aside
        className={cn(
          'h-full w-full shrink-0 border-r border-[color:var(--hairline)] md:w-[330px]',
          activeId && 'hidden md:block',
        )}
      >
        <ConversationList />
      </aside>

      <section
        className={cn(
          'flex h-full min-h-0 min-w-0 flex-1 flex-col',
          !conversation && 'hidden md:flex',
        )}
      >
        {conversation ? (
          <>
            <ChatHeader />
            <MessageList conversation={conversation} />
            <Composer conversation={conversation} />
          </>
        ) : (
          <EmptyChannel />
        )}
      </section>

      {conversation ? <PeerPanel conversation={conversation} /> : null}
    </div>
  );
}
