import { useEffect } from 'react';
import type { StarredMessageDTO } from '@voidlink/shared';
import { formatTime, previewOf } from '../../lib/format';
import { useStarredStore } from '../../store/starred';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { Button } from '../ui/Button';

function previewOfStarred(item: StarredMessageDTO): string {
  const { message } = item;
  if (message.deletedForEveryone) return 'Deleted message';
  return previewOf(message.body, message.type, false, message.call);
}

export function StarredPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const items = useStarredStore((state) => state.items);
  const hasMore = useStarredStore((state) => state.hasMore);
  const loading = useStarredStore((state) => state.loading);
  const loaded = useStarredStore((state) => state.loaded);
  const error = useStarredStore((state) => state.error);
  const load = useStarredStore((state) => state.load);
  const loadMore = useStarredStore((state) => state.loadMore);
  const jumpTo = useStarredStore((state) => state.jumpTo);
  const reset = useStarredStore((state) => state.reset);

  const close = () => {
    reset();
    onClose();
  };

  const dialogRef = useDialogFocus(open, close);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const openItem = (item: StarredMessageDTO) => {
    close();
    void jumpTo(item);
  };

  if (!open) return null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Starred messages"
      className="fixed inset-0 z-50 flex items-end justify-center bg-[color:rgba(5,3,10,0.78)] backdrop-blur-sm md:items-start md:px-3 md:py-16"
    >
      <div
        data-testid="starred-panel"
        className="sheet-phone glass-heavy relative flex max-h-[88dvh] w-full max-w-xl flex-col rounded-b-none rounded-t-2xl md:max-h-none md:rounded-2xl"
      >
        <div
          aria-hidden
          className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-white/20 md:hidden"
        />

        <header className="flex items-center justify-between border-b border-[color:var(--hairline)] px-4 py-3 md:px-6">
          <h2 className="font-display text-lg font-semibold tracking-[-0.01em] text-bone">
            Starred messages
          </h2>
          <button
            type="button"
            onClick={close}
            aria-label="Close starred messages"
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

        <p className="px-4 pt-3 text-xs font-medium text-bone/60 md:px-6">
          {loading && items.length === 0
            ? 'loading…'
            : items.length > 0
              ? `${items.length}${hasMore ? '+' : ''} starred · only you see these`
              : 'only you see these'}
        </p>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-[max(0.5rem,var(--safe-bottom))] pt-2 md:max-h-[55vh] md:flex-none md:pb-2">
          {error ? (
            <div className="px-2 py-6 text-center">
              <p role="alert" className="text-xs text-[color:var(--ember)]">
                {error}
              </p>
              <Button size="sm" variant="ghost" className="mt-2" onClick={() => void load()}>
                Try again
              </Button>
            </div>
          ) : null}

          {!error && loaded && !loading && items.length === 0 ? (
            <div className="px-2 py-8 text-center">
              <p className="text-sm text-bone/60">No starred messages yet.</p>
              <p className="mt-1 text-xs text-bone/60">
                Star a message from its actions menu to keep it here.
              </p>
            </div>
          ) : null}

          {items.length > 0 ? (
            <ul className="space-y-1">
              {items.map((item) => {
                const preview = previewOfStarred(item);
                return (
                  <li key={item.message.id}>
                    <button
                      type="button"
                      onClick={() => openItem(item)}
                      aria-label={`Open starred message from ${item.conversationName}: ${preview}`}
                      className="min-h-11 w-full px-2.5 py-2 text-left transition-colors hover:bg-white/[0.04]"
                    >
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-xs font-medium text-bone/85">
                          {item.conversationName}
                        </span>
                        <span className="shrink-0 text-xs tabular-nums text-bone/60">
                          {formatTime(item.message.createdAt)}
                        </span>
                      </span>
                      <span className="mt-0.5 block text-xs text-bone/60">
                        {item.message.sender?.displayName ?? 'System'}
                      </span>
                      <span className="mt-1 block truncate text-xs leading-relaxed text-bone/70">
                        {preview}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}

          {hasMore ? (
            <div className="flex justify-center py-2">
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loading}
                className="inline-flex min-h-11 items-center rounded-lg border border-[color:var(--hairline)] px-3 text-xs font-medium text-bone/65 transition-colors hover:text-[color:var(--titan-gold-300)] disabled:opacity-40"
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
