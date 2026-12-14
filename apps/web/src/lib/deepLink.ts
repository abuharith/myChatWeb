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
