import { useState } from 'react';
import { cn } from '../lib/cn';
import { useChatStore } from '../store/chat';
import { ConversationList } from '../components/chat/ConversationList';
import { MessageList } from '../components/chat/MessageList';
import { Composer } from '../components/chat/Composer';
import { PeerPanel } from '../components/chat/PeerPanel';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { GemIcon } from '../components/ui/GemIcon';
import { formatLastSeen } from '../lib/format';
import { useChatBackStack } from '../hooks/useChatBackStack';
import { useChatStore as useChat } from '../store/chat';
import { useCallStore } from '../store/call';
import { requestCall } from '../store/precall';
import { NewConversationModal } from '../components/chat/NewConversationModal';
import { SearchPanel } from '../components/chat/SearchPanel';

function ChatHeader({
  onSearch,
  onNew,
  onBack,
}: {
  onSearch: () => void;
  onNew: () => void;
  onBack: () => void;
}) {
  const conversation = useChat((state) =>
    state.conversations.find((item) => item.id === state.activeId),
  );
  const presence = useChat((state) => state.presence);
  const online = useChat((state) => state.online);
  const callPhase = useCallStore((state) => state.phase);
  const callNotice = useCallStore((state) => state.notice);
  const groupCalls = useCallStore((state) => state.groupCalls);
  const groupConversationId = conversation?.type === 'GROUP' ? conversation.id : null;

  // A running call has no ring left to catch: the socket keeps every tab told
  // which group calls it can still join, so a tab that was closed during it,
  // reloaded, or opened on another device offers Join without polling.
  const inProgress =
    callPhase === 'idle' && groupConversationId
      ? (groupCalls[groupConversationId] ?? null)
      : null;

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
    <header className="flex items-center gap-2 border-b border-[color:var(--hairline)] bg-[color:rgba(9,5,16,0.72)] px-3 py-3 backdrop-blur-md sm:gap-3 md:px-5">
      <button
        type="button"
        onClick={onBack}
        aria-label="Back to conversations"
        className="flex h-10 shrink-0 items-center gap-0.5 pr-1 text-bone/70 transition-colors hover:text-bone md:hidden"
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
        <span className="text-xs">Chats</span>
      </button>

      <span className="hidden shrink-0 sm:block">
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
      </span>

      <div className="min-w-0 flex-1">
        <h1 className="truncate font-display text-base tracking-[0.05em] text-bone">
          {title}
        </h1>
        <p className="truncate font-mono text-xs text-bone/60">
          {isGroup
            ? `${conversation.participants.length} titans`
            : status === 'ONLINE'
              ? 'online'
              : lastSeen
                ? `seen ${formatLastSeen(lastSeen)}`
                : 'offline'}
          {!online ? ' · offline' : ''}
        </p>
      </div>

      <div className="flex items-center gap-0.5 sm:gap-1">
        <button
          type="button"
          onClick={onSearch}
          aria-label="Search messages"
          title="Search messages"
          className="flex h-9 w-9 items-center justify-center rounded-full text-bone/70 transition-colors hover:bg-white/[0.05] hover:text-[color:var(--titan-gold-300)] md:hidden"
        >
          <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden>
            <circle cx="10.5" cy="10.5" r="6" fill="none" stroke="currentColor" strokeWidth="1.6" />
            <path d="M15 15l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
        <button
          type="button"
          onClick={onNew}
          aria-label="New conversation"
          title="New conversation"
          className="flex h-9 w-9 items-center justify-center rounded-full text-bone/70 transition-colors hover:bg-white/[0.05] hover:text-[color:var(--titan-gold-300)] md:hidden"
        >
          <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden>
            <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
        {callNotice && callNotice.conversationId === conversation.id ? (
          <p
            role="status"
            data-testid="call-notice"
            className="max-w-[15rem] text-right text-xs leading-snug text-[color:var(--titan-gold-300)]"
          >
            {callNotice.text}
          </p>
        ) : null}
        {isGroup && inProgress ? (
          <button
            type="button"
            onClick={() => requestCall({ type: 'join', call: inProgress, title })}
            data-testid="join-group-call"
            title="Join the call in progress"
            aria-label="Join the group call"
            className="flex min-h-11 items-center gap-1.5 rounded-full border border-[color:rgba(52,211,153,0.45)] bg-[rgba(52,211,153,0.12)] px-3 font-mono text-xs uppercase tracking-[0.12em] text-[color:var(--gem-emerald)] transition-colors hover:brightness-110"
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
                requestCall({
                  type: 'start',
                  conversationId: conversation.id,
                  kind: 'AUDIO',
                  scope: isGroup ? 'GROUP' : 'DIRECT',
                  title,
                })
              }
              disabled={!canCall}
              title={isGroup ? 'Start a group voice call' : 'Start a voice call'}
              aria-label={isGroup ? 'Start a group voice call' : 'Start a voice call'}
              className="flex h-11 w-11 items-center justify-center rounded-full text-bone/60 transition-colors hover:bg-white/[0.05] hover:text-[color:var(--titan-gold-300)] disabled:pointer-events-none disabled:text-bone/60"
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
                requestCall({
                  type: 'start',
                  conversationId: conversation.id,
                  kind: 'VIDEO',
                  scope: isGroup ? 'GROUP' : 'DIRECT',
                  title,
                })
              }
              disabled={!canCall}
              title={isGroup ? 'Start a group video call' : 'Start a video call'}
              aria-label={isGroup ? 'Start a group video call' : 'Start a video call'}
              className="flex h-11 w-11 items-center justify-center rounded-full text-bone/60 transition-colors hover:bg-white/[0.05] hover:text-[color:var(--titan-gold-300)] disabled:pointer-events-none disabled:text-bone/60"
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
        <span className="hidden items-center gap-1.5 border border-[color:var(--hairline)] px-2 py-1 font-mono text-xs uppercase tracking-[0.12em] text-bone/60 sm:flex">
          <GemIcon gem="emerald" size={9} active /> live
        </span>
      </div>
    </header>
  );
}

function EmptyChannel({ onNew }: { onNew: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-8 py-8 text-center">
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
        Choose a conversation
      </h2>
      <p className="mt-2 max-w-sm text-sm leading-relaxed text-bone/60">
        Pick a chat from the list on the left, or start a new one.
      </p>
      <Button className="mt-5" size="sm" variant="gold" onClick={onNew}>
        New conversation
      </Button>
      <div className="mt-8 w-full max-w-sm border border-[color:var(--hairline)] bg-[color:rgba(13,7,21,0.55)] p-4 text-left">
        <p className="text-inscribed">Getting started</p>
        <ol className="mt-2 space-y-2 text-sm leading-relaxed text-bone/80">
          <li>1. Find someone in Contacts and add them.</li>
          <li>2. Open the chat and send a message.</li>
          <li>3. Call, or send a photo, a video or a voice note with the + button in a chat.</li>
        </ol>
      </div>
    </div>
  );
}

export function ChatsScreen() {
  const activeId = useChatStore((state) => state.activeId);
  const conversation = useChatStore((state) =>
    state.conversations.find((item) => item.id === state.activeId),
  );
  const closeActive = useChatStore((state) => state.closeActive);
  const select = useChatStore((state) => state.select);
  // On a phone an open chat is a step in history: system Back closes the chat
  // before it leaves the page.
  const { back } = useChatBackStack(activeId, { onClose: closeActive, onOpen: select });
  const [searchOpen, setSearchOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const openSearch = () => setSearchOpen(true);
  const openNew = () => setNewOpen(true);

  return (
    <div className="flex h-full min-h-0 w-full">
      <aside
        className={cn(
          'h-full w-full shrink-0 border-r border-[color:var(--hairline)] md:w-[330px]',
          activeId && 'hidden md:block',
        )}
      >
        <ConversationList onSearch={openSearch} onNew={openNew} />
      </aside>

      <section
        className={cn(
          'flex h-full min-h-0 min-w-0 flex-1 flex-col',
          !conversation && 'hidden md:flex',
          // Slides in from the right when the chat opens on the phone layout.
          conversation && 'pane-enter',
        )}
      >
        {conversation ? (
          <>
            <ChatHeader onSearch={openSearch} onNew={openNew} onBack={back} />
            <MessageList key={conversation.id} conversation={conversation} />
            <Composer conversation={conversation} />
          </>
        ) : (
          <EmptyChannel onNew={openNew} />
        )}
      </section>

      {conversation ? <PeerPanel conversation={conversation} /> : null}

      <NewConversationModal open={newOpen} onClose={() => setNewOpen(false)} />
      <SearchPanel open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}
