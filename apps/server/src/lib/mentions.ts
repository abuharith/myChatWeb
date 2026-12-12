/**
 * Mention parsing for push delivery. A mention is `@username`, the same sigil
 * people sign in with, and only letters, numbers and underscores are part of
 * it. The text itself is never changed: the mention stays visible in the chat.
 */
const MENTION = /@([a-zA-Z0-9_]{3,32})(?![a-zA-Z0-9_])/g;

/** Lower-case usernames mentioned in a body, each once, in reading order. */
export function mentionedUsernames(body: string | null | undefined): string[] {
  if (!body) return [];
  const found = new Set<string>();
  for (const match of body.matchAll(MENTION)) {
    const name = match[1];
    if (name) found.add(name.toLowerCase());
  }
  return [...found];
}
