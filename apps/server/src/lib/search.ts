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
/** The words a query will search for, in the order they were typed. */
export function extractTerms(input: string): string[] {
  return (input.toLowerCase().match(WORD_RUN) ?? []).slice(0, MAX_TERMS);
}

export function toPrefixTsQuery(input: string): string | null {
  const terms = extractTerms(input);
  if (terms.length === 0) return null;
  return terms.map((term) => `${term}:*`).join(' & ');
}

/**
 * Letters that PostgreSQL's unaccent dictionary folds but NFD does not split.
 * Keep this in step with the dictionary the migration installs. A letter is
 * missing here when the query matches in SQL but the snippet cannot mark it.
 * Keys are lowercase; the uppercase forms fold through `toLowerCase()`.
 */
export const EXTRA_FOLDS: Record<string, string> = {
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  đ: 'd',
  ð: 'd',
  ħ: 'h',
  ł: 'l',
  ŧ: 't',
  þ: 'th',
  ı: 'i',
  ĳ: 'ij',
  ĸ: 'q',
  ŀ: 'l',
  ŉ: "'n",
  ŋ: 'n',
  ſ: 's',
  // Latin Extended Additional (U+1E00–U+1EFF).
  ẚ: 'a',
  ẜ: 's',
  ẝ: 's',
  ỻ: 'll',
  ỽ: 'v',
  ỿ: 'y',
  // The dictionary maps these signs to letters.
  ª: 'a',
  º: 'o',
  µ: 'μ',
};

/**
 * Letters the dictionary keeps whole. NFD would split the mark off (ǣ → æ),
 * which the dictionary does not do, so folding them would mark a word that the
 * query never matched.
 */
export const KEEP_WHOLE = new Set(['ǣ', 'ǯ', 'ǽ', 'ǿ', 'ẛ']);

/** Folds one character the way the stored search vector is folded. */
export function foldChar(char: string): string {
  const lower = char.toLowerCase();
  const mapped = EXTRA_FOLDS[lower];
  if (mapped !== undefined) return mapped;
  if (KEEP_WHOLE.has(lower)) return lower;
  return lower.normalize('NFD').replace(/\p{M}+/gu, '');
}

interface FoldedText {
  text: string;
  /** Original start and end offset of each folded UTF-16 unit. */
  starts: number[];
  ends: number[];
}

/** Folds a body the way the search vector is folded, keeping offsets intact. */
function fold(value: string): FoldedText {
  let text = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let offset = 0;

  for (const char of value) {
    const piece = foldChar(char);
    for (let index = 0; index < piece.length; index += 1) {
      starts.push(offset);
      ends.push(offset + char.length);
    }
    text += piece;
    offset += char.length;
  }

  return { text, starts, ends };
}

const WORD_CHAR = /[\p{L}\p{N}]/u;

const SNIPPET_CONTEXT_CHARS = 160;

/** A snippet never gets longer than this, so one long message stays readable. */
const SNIPPET_MAX_CHARS = 240;

/** Cuts `text` back to its last word break at or before `limit`. */
function cutAtWord(text: string, limit: number): number {
  const space = text.lastIndexOf(' ', limit);
  return space > 0 ? space : limit;
}

/** Whole-word ranges of `terms` in folded text, as original offsets. */
function wordRanges(folded: FoldedText, terms: string[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];

  for (const term of terms) {
    const needle = fold(term).text;
    if (!needle) continue;

    let at = folded.text.indexOf(needle);
    while (at !== -1) {
      const after = at + needle.length;
      const before = at === 0 ? ' ' : folded.text[at - 1]!;
      const next = after >= folded.text.length ? ' ' : folded.text[after]!;
      if (!WORD_CHAR.test(before) && !WORD_CHAR.test(next)) {
        ranges.push([folded.starts[at]!, folded.ends[after - 1]!]);
      }
      at = folded.text.indexOf(needle, after);
    }
  }

  return ranges;
}

/** Wraps each whole-word range of `plain` in the snippet markers. */
function markRanges(plain: string, ranges: Array<[number, number]>): string {
  if (ranges.length === 0) return plain;
  ranges.sort((left, right) => left[0] - right[0]);

  let result = '';
  let cursor = 0;
  for (const [from, to] of ranges) {
    if (from < cursor) continue;
    result +=
      plain.slice(cursor, from) +
      SEARCH_HIGHLIGHT.open +
      plain.slice(from, to) +
      SEARCH_HIGHLIGHT.close;
    cursor = to;
  }
  return result + plain.slice(cursor);
}

/**
 * `ts_headline` cannot mark a word when the query lost its accents, because
 * the marked body still carries them. This fallback folds the body like
 * `unaccent()` and marks the original characters, so "café" stays accented and
 * still gets the marker. Markers are control characters, never HTML.
 * Only whole words are marked: "cafe" leaves "cafeteria" alone, as a reader
 * expects, even though the search query matches by prefix.
 */
export function highlightTerms(body: string, terms: string[]): string {
  const ranges = wordRanges(fold(body), terms);

  // A prefix-only match ("mono" in "monolith") has no whole word to mark.
  // Show the start of the body, cut short, rather than the whole message.
  if (ranges.length === 0) {
    if (body.length <= SNIPPET_MAX_CHARS) return body;
    return `${body.slice(0, cutAtWord(body, SNIPPET_MAX_CHARS))} …`;
  }
  ranges.sort((left, right) => left[0] - right[0]);

  // One window around the matches, cut on word boundaries.
  let start = Math.max(0, ranges[0]![0] - SNIPPET_CONTEXT_CHARS);
  if (start > 0) {
    const space = body.indexOf(' ', start);
    start = space === -1 ? start : space + 1;
  }
  let end = Math.min(
    body.length,
    ranges[ranges.length - 1]![1] + SNIPPET_CONTEXT_CHARS,
    start + SNIPPET_MAX_CHARS,
  );
  if (end < body.length) {
    const space = body.lastIndexOf(' ', end);
    if (space > start) end = space;
  }
  // The cut must not fall inside a marked word: keep it whole.
  for (let changed = true; changed; ) {
    changed = false;
    for (const [from, to] of ranges) {
      if (from < end && to > end) {
        end = to;
        changed = true;
      }
    }
  }

  let snippet = start > 0 ? '… ' : '';
  let cursor = start;
  for (const [from, to] of ranges) {
    if (to <= start || from >= end) continue;
    const rangeStart = Math.max(from, start);
    const rangeEnd = Math.min(to, end);
    if (rangeStart < cursor) continue;
    snippet +=
      body.slice(cursor, rangeStart) +
      SEARCH_HIGHLIGHT.open +
      body.slice(rangeStart, rangeEnd) +
      SEARCH_HIGHLIGHT.close;
    cursor = rangeEnd;
  }
  snippet += body.slice(cursor, end);

  return end < body.length ? `${snippet} …` : snippet;
}

/**
 * `ts_headline` marks by lexeme prefix, so its snippet bolds the start of
 * "cafeteria" for a search of "cafe". This rewrites its markers with the same
 * whole-word rule as `highlightTerms`, so both snippet paths agree.
 */
export function markSnippetTerms(snippet: string, terms: string[]): string {
  const plain = snippet.split(SEARCH_HIGHLIGHT.open).join('').split(SEARCH_HIGHLIGHT.close).join('');
  return markRanges(plain, wordRanges(fold(plain), terms));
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
