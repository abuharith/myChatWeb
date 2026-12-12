import type { UserSummaryDTO } from '@voidlink/shared';

/**
 * The same mention rule the server reads: `@name` with letters, numbers and
 * underscores, 3 to 32 of them. The picker only helps write it; the server is
 * still the one that decides who is mentioned.
 */
// A mention starts a word: an e-mail such as `me@voidlink.app` stays plain text.
const MENTION_SPLIT = /((?<=^|[\s([{,;:])@[a-zA-Z0-9_]{3,32}(?![a-zA-Z0-9_]))/;
const MENTION_AT_CARET = /(^|\s)@([a-zA-Z0-9_]*)$/;

export interface MentionPart {
  text: string;
  mention: boolean;
}

/** Body text split into plain runs and mention runs, in reading order. */
export function splitMentions(body: string): MentionPart[] {
  return body
    .split(MENTION_SPLIT)
    .map((text, index) => ({ text, mention: index % 2 === 1 }))
    .filter((part) => part.text.length > 0);
}

export interface MentionQuery {
  /** Index of the `@` in the composer text. */
  start: number;
  /** Caret index where the typed name ends. */
  end: number;
  /** What is typed after the `@`, without the sigil. */
  query: string;
}

/**
 * The mention being typed at the caret, if one is open: `@` at the start of the
 * text or after a space, with no whitespace after it.
 */
export function mentionQueryAt(value: string, caret: number): MentionQuery | null {
  const match = MENTION_AT_CARET.exec(value.slice(0, caret));
  if (!match) return null;
  const query = match[2] ?? '';
  return { start: caret - query.length - 1, end: caret, query };
}

/**
 * People to offer for the typed name. A username match comes before a display
 * name match, and a prefix before a match in the middle.
 */
export function matchMentionPeople(
  people: UserSummaryDTO[],
  query: string,
  limit = 6,
): UserSummaryDTO[] {
  const needle = query.toLowerCase();
  if (!needle) return people.slice(0, limit);

  const scored: Array<{ person: UserSummaryDTO; rank: number }> = [];
  for (const person of people) {
    const username = person.username.toLowerCase();
    const name = person.displayName.toLowerCase();
    if (username.startsWith(needle)) scored.push({ person, rank: 0 });
    else if (name.startsWith(needle)) scored.push({ person, rank: 1 });
    else if (username.includes(needle) || name.includes(needle)) {
      scored.push({ person, rank: 2 });
    }
  }

  return scored
    .sort(
      (left, right) =>
        left.rank - right.rank ||
        left.person.displayName.localeCompare(right.person.displayName),
    )
    .slice(0, limit)
    .map((entry) => entry.person);
}
