import { useState } from 'react';
import type { ConversationDTO, MessageDTO } from '@voidlink/shared';
import { useChatStore } from '../../store/chat';
import { useDialogFocus } from '../../hooks/useDialogFocus';

function titleOf(conversation: ConversationDTO): string {
  return conversation.title ?? conversation.peer?.displayName ?? 'Group';
}

/**
 * "Forward to" picker: lists the caller's other chats, lets them tick one or
 * more, and sends the forward. Errors stay inside the dialog so the pick holds.
 */
export function ForwardDialog({
  conversation,
  message,
  onClose,
  onForwarded,
}: {
  conversation: ConversationDTO;
  message: MessageDTO;
  onClose: () => void;
  onForwarded: () => void;
}) {
  const conversations = useChatStore((state) => state.conversations);
  const forwardMessage = useChatStore((state) => state.forwardMessage);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dialogRef = useDialogFocus(true, onClose);

  const targets = conversations.filter((entry) => entry.id !== conversation.id);

  const toggle = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const submit = async () => {
    if (selected.size === 0 || busy) return;
    setBusy(true);
    setError(null);
    const result = await forwardMessage(message.id, [...selected]);
    setBusy(false);
    if (result.ok) onForwarded();
    else setError(result.error);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Forward to"
        tabIndex={-1}
        className="w-full max-w-sm border border-[color:var(--hairline)] bg-[color:rgba(12,8,20,0.98)] p-4 shadow-glow-gold outline-none"
        onClick={(event) => event.stopPropagation()}
      >
        <p className="text-xs font-medium text-[color:var(--titan-gold-300)]">
          Forward to
        </p>
        {targets.length === 0 ? (
          <p className="mt-3 text-sm text-bone/55">No other chats to forward to.</p>
        ) : (
          <div className="mt-3 max-h-60 space-y-1 overflow-y-auto">
            {targets.map((target) => {
              const title = titleOf(target);
              return (
                <label
                  key={target.id}
                  className="flex cursor-pointer items-center gap-2 border border-[color:var(--hairline)] bg-black/30 px-2.5 py-2 text-sm text-bone/85"
                >
                  <input
                    type="checkbox"
                    aria-label={title}
                    checked={selected.has(target.id)}
                    onChange={() => toggle(target.id)}
                    className="accent-[color:var(--titan-gold-500)]"
                  />
                  <span className="truncate">{title}</span>
                </label>
              );
            })}
          </div>
        )}

        {error ? (
          <p role="alert" className="mt-2 text-xs text-[color:var(--ember)]">
            {error}
          </p>
        ) : null}

        <div className="mt-4 flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-11 items-center rounded-lg px-1.5 text-xs font-medium text-bone/65 hover:text-bone"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={selected.size === 0 || busy}
            className="inline-flex min-h-11 items-center rounded-lg border border-[color:rgba(201,162,39,0.5)] px-3 text-xs font-medium text-[color:var(--titan-gold-300)] disabled:opacity-40"
          >
            Forward
          </button>
        </div>
      </div>
    </div>
  );
}
