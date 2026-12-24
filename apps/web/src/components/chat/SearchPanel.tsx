import { useEffect, useRef } from 'react';
import type { MessageSearchHit } from '@voidlink/shared';
import { SEARCH_HIGHLIGHT } from '@voidlink/shared';
import { cn } from '../../lib/cn';
import { formatTime } from '../../lib/format';
import { useChatStore } from '../../store/chat';
import { useSearchStore } from '../../store/search';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';

interface Segment {
  text: string;
  match: boolean;
}

/** The server marks matches with control characters, never HTML. */
function segments(text: string): Segment[] {
  const parts: Segment[] = [];
  let index = 0;

  while (index < text.length) {
    const open = text.indexOf(SEARCH_HIGHLIGHT.open, index);
    if (open === -1) {
      parts.push({ text: text.slice(index), match: false });
      break;
    }
    if (open > index) parts.push({ text: text.slice(index, open), match: false });

    const close = text.indexOf(SEARCH_HIGHLIGHT.close, open + 1);
    if (close === -1) {
      parts.push({ text: text.slice(open + 1), match: true });
      break;
    }
    parts.push({ text: text.slice(open + 1, close), match: true });
    index = close + 1;
  }

  return parts;
}

function Snippet({ text }: { text: string }) {
  return (
    <span>
      {segments(text).map((segment, index) =>
        segment.match ? (
          <mark
            key={index}
            className="bg-transparent font-medium text-[color:var(--titan-gold-300)]"
          >
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </span>
  );
}

export function SearchPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const query = useSearchStore((state) => state.query);
  const setQuery = useSearchStore((state) => state.setQuery);
  const conversationId = useSearchStore((state) => state.conversationId);
  const setConversationId = useSearchStore((state) => state.setConversationId);
  const hits = useSearchStore((state) => state.hits);
  const hasMore = useSearchStore((state) => state.hasMore);
  const loading = useSearchStore((state) => state.loading);
  const error = useSearchStore((state) => state.error);
  const search = useSearchStore((state) => state.search);
  const loadMore = useSearchStore((state) => state.loadMore);
  const jumpTo = useSearchStore((state) => state.jumpTo);
  const reset = useSearchStore((state) => state.reset);

  const conversations = useChatStore((state) => state.conversations);
  const activeId = useChatStore((state) => state.activeId);
  const inputRef = useRef<HTMLInputElement>(null);

  const close = () => {
    reset();
    onClose();
  };

  // Focus stays inside the dialog, Esc closes, and focus returns on close.
  const dialogRef = useDialogFocus(open, close, { initialFocus: inputRef });

  // Every edit already clears the previous results, so this only debounces.
  useEffect(() => {
    if (!open || query.trim().length < 2) return;
    const timer = setTimeout(() => void search(), 250);
    return () => clearTimeout(timer);
  }, [open, query, conversationId, search]);

  const titleOf = (id: string) => {
    const conversation = conversations.find((item) => item.id === id);
    return conversation?.title ?? conversation?.peer?.displayName ?? 'Conversation';
  };

  const openHit = (hit: MessageSearchHit) => {
    close();
    void jumpTo(hit);
  };

  if (!open) return null;

  const typed = query.trim().length >= 2;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Search messages"
      className="fixed inset-0 z-50 flex items-end justify-center bg-[color:rgba(5,3,10,0.78)] backdrop-blur-sm md:items-start md:px-3 md:py-16"
    >
      <div
        data-testid="search-panel"
        className="sheet-phone glass-heavy chamfer relative flex max-h-[88dvh] w-full max-w-xl flex-col rounded-t-2xl md:max-h-none md:rounded-none"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-[linear-gradient(90deg,transparent,rgba(242,212,114,0.35),transparent)]"
        />
        <div
          aria-hidden
          className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-white/20 md:hidden"
        />

        <header className="flex items-center justify-between border-b border-[color:var(--hairline)] px-4 py-3 md:px-6">
          <h2 className="font-display text-lg tracking-[0.08em] text-bone">Search messages</h2>
          <button
            type="button"
            onClick={close}
            aria-label="Close search"
            className="flex h-11 w-11 -mr-2 shrink-0 items-center justify-center text-bone/60 transition-colors hover:text-[color:var(--titan-gold-300)]"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden>
              <path
                d="M6 6l12 12M18 6L6 18"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </header>

        <div className="space-y-2.5 px-4 py-3 md:px-6">
          <Input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Words from any channel"
            aria-label="Search messages"
            autoComplete="off"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 flex-1 basis-40 font-mono text-xs uppercase tracking-[0.14em] text-bone/60">
              {loading
                ? 'searching…'
                : hits.length > 0
                  ? `${hits.length}${hasMore ? '+' : ''} found`
                  : 'full-text · every channel you are in'}
            </p>
            {activeId ? (
              <button
                type="button"
                aria-pressed={conversationId === activeId}
                onClick={() => setConversationId(conversationId === activeId ? null : activeId)}
                className={cn(
                  'min-h-11 shrink-0 whitespace-nowrap border px-2.5 font-mono text-xs uppercase tracking-[0.12em] transition-colors',
                  conversationId === activeId
                    ? 'border-[color:var(--titan-gold-500)] text-[color:var(--titan-gold-300)]'
                    : 'border-[color:var(--hairline)] text-bone/60 hover:text-bone/70',
                )}
              >
                Only this chat
              </button>
            ) : null}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto border-t border-[color:var(--hairline)] px-2 pb-[max(0.5rem,var(--safe-bottom))] pt-2 md:max-h-[55vh] md:flex-none md:pb-2">
          {error ? (
            <p role="alert" className="px-2 py-6 text-center text-xs text-[color:var(--ember)]">
              {error}
            </p>
          ) : null}

          {!error && typed && !loading && hits.length === 0 ? (
            <div className="px-2 py-8 text-center">
              <p className="text-sm text-bone/60">
                No messages match your search. Try different words.
              </p>
              <Button
                size="sm"
                variant="ghost"
                className="mt-3"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
              >
                Clear search
              </Button>
            </div>
          ) : null}

          {hits.length > 0 ? (
            <ul className="space-y-1">
              {hits.map((hit) => (
                <li key={hit.message.id}>
                  <button
                    type="button"
                    onClick={() => openHit(hit)}
                    className="w-full px-2.5 py-2 text-left transition-colors hover:bg-white/[0.04]"
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="truncate font-display text-[0.78rem] tracking-[0.04em] text-bone/85">
                        {titleOf(hit.message.conversationId)}
                      </span>
                      <span className="shrink-0 font-mono text-xs text-bone/60">
                        {formatTime(hit.message.createdAt)}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-xs text-bone/60">
                      {hit.message.sender?.displayName ?? 'System'}
                    </span>
                    <span className="mt-1 block text-xs leading-relaxed text-bone/70">
                      <Snippet text={hit.snippet} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {hasMore ? (
            <div className="flex justify-center py-2">
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loading}
                className="border border-[color:var(--hairline)] px-3 py-1 font-mono text-xs uppercase tracking-[0.12em] text-bone/60 transition-colors hover:text-[color:var(--titan-gold-300)] disabled:opacity-40"
              >
                Load more
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
