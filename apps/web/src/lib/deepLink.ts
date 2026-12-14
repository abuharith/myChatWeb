/**
 * A notification click opens the app at `/?conversation=<id>`. The shell reads
 * that once on start, opens the thread, and removes the parameter so a reload
 * does not replay a link the person already used.
 */
export const CONVERSATION_PARAM = 'conversation';

/** Conversation ids are cuid-like: letters, digits, `_` and `-`. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The conversation a notification named, or null when the link says nothing usable. */
export function conversationFromSearch(search: string): string | null {
  const id = new URLSearchParams(search).get(CONVERSATION_PARAM)?.trim();
  return id && SAFE_ID.test(id) ? id : null;
}

/** The same query string without the deep-link parameter, ready for the address bar. */
export function searchWithoutConversation(search: string): string {
  const params = new URLSearchParams(search);
  params.delete(CONVERSATION_PARAM);
  const next = params.toString();
  return next ? `?${next}` : '';
}

/**
 * What the shell should do with a linked conversation it has not opened yet.
 * `wait` means the list is still loading, so a thread that is not there yet may
 * still arrive. `missing` means the list is settled without it: the link is
 * stale, or the thread belongs to someone else, so the list stays in view.
 */
export type LinkDecision = 'wait' | 'open' | 'missing';

export function conversationLinkState(
  conversationId: string,
  conversations: Array<{ id: string }>,
  loading: boolean,
): LinkDecision {
  if (conversations.some((conversation) => conversation.id === conversationId)) {
    return 'open';
  }
  return loading ? 'wait' : 'missing';
}

export interface LinkStore {
  conversations: Array<{ id: string }>;
  loadingConversations: boolean;
}

/**
 * Watches a linked conversation until the list can answer for it, then calls
 * `close` once when the account is not in it. Returns the stop function, which
 * the shell uses on unmount; the watch also stops itself after the answer.
 */
export function watchConversationLink(
  conversationId: string,
  getState: () => LinkStore,
  subscribe: (listener: () => void) => () => void,
  close: () => void,
): () => void {
  let unsubscribe: (() => void) | null = null;
  let answered = false;

  const stop = () => {
    answered = true;
    unsubscribe?.();
    unsubscribe = null;
  };

  const settle = (): boolean => {
    if (answered) return true;
    const state = getState();
    const decision = conversationLinkState(
      conversationId,
      state.conversations,
      state.loadingConversations,
    );
    if (decision === 'wait') return false;
    stop();
    if (decision === 'missing') close();
    return true;
  };

  if (settle()) return stop;
  unsubscribe = subscribe(() => {
    settle();
  });
  return stop;
}
