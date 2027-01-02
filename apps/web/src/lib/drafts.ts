/**
 * Message drafts (WP-F F7): the text typed in a composer is kept per account
 * and chat on this device, so switching chats or closing the app does not lose
 * it. It stays on the device; nothing is sent to the server until Send.
 */
export const DRAFT_MAX_CHARS = 4000;

export function draftKey(userId: string, conversationId: string): string {
  return `voidlink:draft:${userId}:${conversationId}`;
}

export function readDraft(userId: string, conversationId: string): string {
  try {
    return localStorage.getItem(draftKey(userId, conversationId)) ?? '';
  } catch {
    return '';
  }
}

export function writeDraft(userId: string, conversationId: string, text: string): void {
  try {
    const key = draftKey(userId, conversationId);
    if (!text) localStorage.removeItem(key);
    else localStorage.setItem(key, text.slice(0, DRAFT_MAX_CHARS));
  } catch {
    // Storage blocked or full: the draft still lives in the open composer.
  }
}
