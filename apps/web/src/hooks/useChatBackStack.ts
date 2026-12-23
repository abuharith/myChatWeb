import { useCallback, useEffect, useRef } from 'react';
import { chatHistoryEntry, isChatHistoryEntry } from '../lib/chatStack';
import { matchesWideLayout } from '../lib/layout';

export interface ChatBackStackOptions {
  onClose: () => void;
  onOpen: (conversationId: string) => void;
}

/**
 * Keeps the phone chat stack in browser history. Opening a chat in the
 * single-pane layout pushes one history entry, so the system back gesture,
 * the Android back button and the browser Back button close the chat before
 * they leave the page; Forward opens the chat again. On the wide layout the
 * list and the chat share the screen, so nothing is pushed.
 */
export function useChatBackStack(
  activeId: string | null,
  { onClose, onOpen }: ChatBackStackOptions,
): { back: () => void } {
  const pushedRef = useRef(false);
  const activeRef = useRef(activeId);
  activeRef.current = activeId;

  useEffect(() => {
    if (!activeId) {
      pushedRef.current = false;
      return;
    }
    if (matchesWideLayout()) return;
    if (pushedRef.current) return;
    pushedRef.current = true;
    const current = window.history.state as unknown;
    // Returning to the Chats tab from another screen mounts this component
    // again while its entry is still current: do not push a second one.
    if (!(isChatHistoryEntry(current) && current.conversationId === activeId)) {
      window.history.pushState(chatHistoryEntry(activeId), '', window.location.href);
    }
  }, [activeId]);

  useEffect(() => {
    const onPop = () => {
      const state = window.history.state as unknown;
      if (isChatHistoryEntry(state)) {
        pushedRef.current = true;
        if (activeRef.current !== state.conversationId) onOpen(state.conversationId);
        return;
      }
      if (!pushedRef.current) return;
      pushedRef.current = false;
      if (activeRef.current) onClose();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [onClose, onOpen]);

  const back = useCallback(() => {
    if (pushedRef.current) {
      pushedRef.current = false;
      window.history.back();
    }
    onClose();
  }, [onClose]);

  return { back };
}
