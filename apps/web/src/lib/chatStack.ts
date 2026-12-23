/**
 * One history entry is pushed when a chat opens in the single-pane phone
 * layout. Its state carries this key so the shell can tell its own entries
 * from the page's first entry or from a notification deep link.
 */
export const CHAT_HISTORY_KEY = 'voidlinkChat';

export interface ChatHistoryEntry {
  [CHAT_HISTORY_KEY]: 'chat';
  conversationId: string;
}

export function chatHistoryEntry(conversationId: string): ChatHistoryEntry {
  return { [CHAT_HISTORY_KEY]: 'chat', conversationId };
}

export function isChatHistoryEntry(state: unknown): state is ChatHistoryEntry {
  if (!state || typeof state !== 'object') return false;
  const candidate = state as Record<string, unknown>;
  return (
    candidate[CHAT_HISTORY_KEY] === 'chat' && typeof candidate.conversationId === 'string'
  );
}
