/** Longest link that gets a preview or becomes a link in message text. */
export const LINK_PREVIEW_MAX_URL_LENGTH = 2048;
/** Most previews one message can hold; extra links only show as links. */
export const LINK_PREVIEW_MAX_PER_MESSAGE = 3;

/** A link preview shown under a message (WP-F F4). */
export interface LinkPreviewDTO {
  id: string;
  url: string;
  title: string | null;
  description: string | null;
  siteName: string | null;
  /** Signed, time-limited URL of the copied preview image; null when there is none. */
  imageUrl: string | null;
}

/** One http(s) link found in a message body, with its text range. */
export interface LinkMatch {
  url: string;
  start: number;
  end: number;
}

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;

/**
 * Returns the raw link if it is plain http(s) with a host, no user name or
 * password, and no longer than the limit. Other schemes (`javascript:`,
 * `file:`, `data:`) are refused, so they never become clickable links or
 * server fetch targets.
 */
export function safeLinkUrl(raw: string): string | null {
  if (raw.length === 0 || raw.length > LINK_PREVIEW_MAX_URL_LENGTH) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!parsed.hostname) return null;
  if (parsed.username || parsed.password) return null;
  return raw;
}

/** Drops sentence punctuation and unmatched closing brackets from a match. */
function trimLink(raw: string): string {
  let url = raw;
  for (;;) {
    const withoutPunctuation = url.replace(/[.,;:!?]+$/, '');
    if (withoutPunctuation !== url) {
      url = withoutPunctuation;
      continue;
    }
    const last = url.at(-1);
    if (last && (last === ')' || last === ']' || last === '}')) {
      const open = last === ')' ? '(' : last === ']' ? '[' : '{';
      const opens = url.split(open).length - 1;
      const closes = url.split(last).length - 1;
      if (closes > opens) {
        url = url.slice(0, -1);
        continue;
      }
    }
    return url;
  }
}

/**
 * Finds every plain http(s) link in the text, in order. The same URL can
 * appear more than once; callers that fetch or show one card per URL dedupe it.
 */
export function extractLinks(body: string): LinkMatch[] {
  const links: LinkMatch[] = [];
  for (const match of body.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0;
    const trimmed = trimLink(match[0]);
    const url = safeLinkUrl(trimmed);
    if (!url) continue;
    links.push({ url, start, end: start + trimmed.length });
  }
  return links;
}

/** The first few unique links of a message; used by the preview fetcher. */
export function linksToPreview(body: string): string[] {
  const unique: string[] = [];
  for (const link of extractLinks(body)) {
    if (!unique.includes(link.url)) unique.push(link.url);
    if (unique.length >= LINK_PREVIEW_MAX_PER_MESSAGE) break;
  }
  return unique;
}
