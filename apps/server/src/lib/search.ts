import { SEARCH_HIGHLIGHT } from '@voidlink/shared';

/** Prefix search keeps "mono" matching "monolith"; a full boolean parser would not. */
const MAX_TERMS = 12;

/** Letters and digits in any script, so Arabic, Cyrillic and accented words survive. */
const WORD_RUN = /[\p{L}\p{N}\p{M}]+/gu;

/**
 * Turns free text into a lexeme-prefix `tsquery` for `to_tsquery('simple', …)`.
 * Punctuation and operators are dropped rather than parsed, so a body of
 * `a & !b` can never become a syntax error or an operator injection.
 * Returns null when nothing searchable is left.
 */
export function toPrefixTsQuery(input: string): string | null {
  const terms = (input.toLowerCase().match(WORD_RUN) ?? []).slice(0, MAX_TERMS);
  if (terms.length === 0) return null;
  return terms.map((term) => `${term}:*`).join(' & ');
}

/**
 * Control characters instead of HTML tags: a message body can never inject
 * markup into a snippet, and the client renders matches without innerHTML.
 */
export const headlineOptions = [
  `StartSel=${SEARCH_HIGHLIGHT.open}`,
  `StopSel=${SEARCH_HIGHLIGHT.close}`,
  'MaxWords=18',
  'MinWords=6',
  'ShortWord=3',
  'MaxFragments=2',
  'FragmentDelimiter= … ',
].join(', ');

export interface SearchCursor {
  rank: number;
  seq: bigint;
}

/** Opaque to the client: rank is an implementation detail of the ordering. */
export function encodeSearchCursor(cursor: SearchCursor): string {
  return `${cursor.rank}:${cursor.seq.toString()}`;
}

export function decodeSearchCursor(value: string): SearchCursor | null {
  const separator = value.lastIndexOf(':');
  if (separator <= 0) return null;
  const rank = Number(value.slice(0, separator));
  const seq = value.slice(separator + 1);
  if (!Number.isFinite(rank) || !/^\d+$/.test(seq)) return null;
  return { rank, seq: BigInt(seq) };
}
