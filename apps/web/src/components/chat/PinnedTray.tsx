import { useEffect, useState } from 'react';
import type { ConversationDTO, MessageDTO } from '@voidlink/shared';
import { useChatStore } from '../../store/chat';

const NO_PINS: MessageDTO[] = [];

function previewOf(message: MessageDTO): string {
  if (message.body) return message.body;
  if (message.attachments.length > 0) return '[Attachment]';
  return '[Message]';
}

/**
 * A slim bar above the message list when a chat has pinned messages. It shows
 * the count and latest pin; a click opens the full list with Jump and Unpin.
 * It stays hidden when the chat has no pins and the load did not fail.
 */
export function PinnedTray({ conversation }: { conversation: ConversationDTO }) {
  const pins = useChatStore((state) => state.pinned[conversation.id] ?? NO_PINS);
  const loadError = useChatStore((state) => state.pinnedErrors[conversation.id] ?? null);
  const pinErrors = useChatStore((state) => state.pinErrors);
  const loadPinned = useChatStore((state) => state.loadPinned);
  const pinMessage = useChatStore((state) => state.pinMessage);
  const focusMessage = useChatStore((state) => state.focusMessage);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
    void loadPinned(conversation.id);
  }, [conversation.id, loadPinned]);

  const latest = pins[0];

  if (pins.length === 0 && !loadError) return null;

  return (
    <div className="border-b border-[color:var(--hairline)] bg-[color:rgba(13,7,21,0.6)] px-4 py-1.5 md:px-6">
      {latest ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex w-full min-w-0 items-center gap-2 text-left"
        >
          <span aria-hidden className="shrink-0 text-[color:var(--gem-amber)]">
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <path
                d="M9 3h6l-1 6 3 2v2H7v-2l3-2-1-6ZM12 13v8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span className="shrink-0 text-xs font-medium text-[color:var(--gem-amber)]">
            {pins.length} pinned
          </span>
          <span className="truncate text-xs text-bone/60">
            {latest.sender?.displayName ?? 'Unknown'}: {previewOf(latest)}
          </span>
        </button>
      ) : null}

      {loadError ? (
        <div
          role="status"
          className="flex min-w-0 items-center gap-2 text-xs text-[color:var(--ember)]"
        >
          <span className="truncate">{loadError}</span>
          <button
            type="button"
            onClick={() => void loadPinned(conversation.id)}
            className="inline-flex min-h-11 shrink-0 items-center rounded-lg px-2 text-xs font-medium text-bone/65 hover:text-bone"
          >
            Reload
          </button>
        </div>
      ) : null}

      {open && pins.length > 0 ? (
        <ul aria-label="Pinned messages" className="mt-2 max-h-48 space-y-1 overflow-y-auto">
          {pins.map((message) => (
            <li
              key={message.id}
              className="flex items-center gap-2 border border-[color:var(--hairline)] bg-black/30 px-2.5 py-1.5"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs text-bone/85">
                  <span className="text-[color:var(--titan-gold-300)]">
                    {message.sender?.displayName ?? 'Unknown'}
                  </span>
                  {': '}
                  {previewOf(message)}
                </p>
                {pinErrors[message.id] ? (
                  <p role="alert" className="mt-0.5 text-xs text-[color:var(--ember)]">
                    {pinErrors[message.id]}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  void focusMessage(conversation.id, message.id, message.seq);
                }}
                className="inline-flex min-h-11 shrink-0 items-center rounded-lg px-2 text-xs font-medium text-bone/65 hover:text-[color:var(--titan-gold-300)]"
              >
                Jump
              </button>
              <button
                type="button"
                onClick={() => void pinMessage(message.id, false)}
                className="inline-flex min-h-11 shrink-0 items-center rounded-lg px-2 text-xs font-medium text-bone/65 hover:text-[color:var(--ember)]"
              >
                Unpin
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
