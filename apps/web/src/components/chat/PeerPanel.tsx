import type { ConversationDTO } from '@voidlink/shared';
import { cn } from '../../lib/cn';
import { formatLastSeen } from '../../lib/format';
import { useChatStore } from '../../store/chat';
import { GroupAdminPanel } from './GroupAdminPanel';
import { SharedMediaPanel } from './SharedMediaPanel';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { GemIcon } from '../ui/GemIcon';
import { Panel } from '../ui/Panel';

function presenceLabel(presence: string | undefined): string {
  if (presence === 'ONLINE') return 'online';
  if (presence === 'AWAY') return 'away';
  if (presence === 'DND') return 'do not disturb';
  return 'offline';
}

export function PeerPanel({
  conversation,
  className,
  onClose,
}: {
  conversation: ConversationDTO;
  /** Placement: the docked column shows only at 2xl; below that a sheet shows it. */
  className?: string;
  /** When set, the panel is a dismissible sheet and shows a close button. */
  onClose?: () => void;
}) {
  const live = useChatStore((state) => state.presence);
  const conversationError = useChatStore((state) => state.conversationErrors[conversation.id]);
  const pinConversation = useChatStore((state) => state.pinConversation);
  const archiveConversation = useChatStore((state) => state.archiveConversation);
  const peer = conversation.peer;
  const peerPresence = peer ? (live[peer.id]?.presence ?? peer.presence) : undefined;
  const lastSeen = peer ? (live[peer.id]?.lastSeenAt ?? peer.lastSeenAt) : null;
  const title = conversation.title ?? peer?.displayName ?? 'Unknown';
  const isGroup = conversation.type === 'GROUP';
  const saved = conversation.saved;

  return (
    <aside
      className={cn(
        'relative flex h-full w-full shrink-0 flex-col gap-3 overflow-y-auto border-l border-[color:var(--hairline)] bg-[#0b0613] p-4 2xl:w-[320px] 2xl:bg-[color:rgba(9,5,16,0.72)] 2xl:backdrop-blur-md',
        className,
      )}
    >
      {onClose ? (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close chat details"
          className="absolute right-1 top-2 flex h-11 w-11 items-center justify-center rounded-full text-bone/60 transition-colors hover:text-[color:var(--titan-gold-300)]"
        >
          <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden>
            <path
              d="M6 6l12 12M18 6L6 18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        </button>
      ) : null}
      <div className="flex flex-col items-center px-2 pt-2 text-center">
        <Avatar
          name={title}
          src={conversation.avatarUrl ?? peer?.avatarUrl ?? undefined}
          size="xl"
          gem={isGroup ? 'amber' : 'violet'}
          presence={!isGroup && peerPresence === 'ONLINE' ? 'online' : !isGroup && peerPresence === 'AWAY' ? 'away' : !isGroup && peerPresence === 'DND' ? 'dnd' : !isGroup ? 'offline' : undefined}
        />
        <h2 className="mt-3 font-display text-lg font-semibold tracking-[-0.01em] text-bone">{title}</h2>
        {peer ? <p className="font-mono text-xs text-bone/60">@{peer.username}</p> : null}
        {saved ? (
          <p className="mt-1.5 text-xs text-bone/60">Only you · private notes</p>
        ) : (
          <p className="mt-1.5 flex items-center gap-1.5 text-xs text-bone/60">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{
                background:
                  peerPresence === 'ONLINE'
                    ? 'var(--gem-emerald)'
                    : peerPresence === 'AWAY'
                      ? 'var(--gem-amber)'
                      : peerPresence === 'DND'
                        ? 'var(--gem-crimson)'
                        : 'var(--ash)',
              }}
            />
            {presenceLabel(peerPresence)}
            {peerPresence !== 'ONLINE' && lastSeen ? ` · seen ${formatLastSeen(lastSeen)}` : ''}
          </p>
        )}
      </div>

      <Panel title="Details" className="mt-2">
        <dl className="space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <dt className="text-bone/60">Type</dt>
            <dd className="text-bone/75">{saved ? 'Saved' : isGroup ? 'Group' : 'Direct'}</dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-bone/60">Members</dt>
            <dd className="font-mono text-bone/75">{conversation.participants.length}</dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-bone/60">Encryption</dt>
            <dd className="flex items-center gap-1.5 text-bone/75">
              <GemIcon gem="emerald" size={11} active /> at rest
            </dd>
          </div>
        </dl>
      </Panel>

      {saved ? (
        <Panel title="Chat">
          <p className="text-xs leading-relaxed text-bone/60">
            Saved messages is your private chat with yourself. Notes and files here stay in
            your account only.
          </p>
        </Panel>
      ) : (
      <Panel title="Chat">
        <div className="flex flex-col gap-2">
          {conversation.archived ? (
            <Button
              block
              size="sm"
              onClick={() => void archiveConversation(conversation.id, false)}
            >
              Unarchive chat
            </Button>
          ) : (
            <>
              <Button
                block
                size="sm"
                onClick={() => void pinConversation(conversation.id, !conversation.pinned)}
              >
                {conversation.pinned ? 'Unpin chat' : 'Pin chat'}
              </Button>
              <Button
                block
                size="sm"
                variant="ghost"
                onClick={() => void archiveConversation(conversation.id, true)}
              >
                Archive chat
              </Button>
            </>
          )}
          <p className="text-xs leading-relaxed text-bone/60">
            Pinned chats stay at the top, up to 5. Archived chats move to the Archived list.
          </p>
          {conversationError ? (
            <p role="alert" className="text-xs leading-relaxed text-[color:var(--ember)]">
              {conversationError}
            </p>
          ) : null}
        </div>
      </Panel>
      )}

      {isGroup ? <GroupAdminPanel conversation={conversation} /> : null}

      <SharedMediaPanel conversationId={conversation.id} />

      <Panel title="Security">
        <p className="text-xs leading-relaxed text-bone/60">
          Access tokens live 15 minutes; refresh tokens rotate every use and reuse revokes the
          session family. Message bodies are stored behind Postgres at rest.
        </p>
      </Panel>
    </aside>
  );
}
