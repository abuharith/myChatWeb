import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { LINK_PREVIEW_MAX_URL_LENGTH } from '@voidlink/shared';

/**
 * SSRF-safe link preview fetcher (WP-F F4).
 *
 * Every hop (the first request and each redirect) is checked the same way:
 * only http/https, no user name or password in the URL, DNS resolved first,
 * every resolved address must be a public unicast address, and the connection
 * is pinned to the checked address so a second DNS answer cannot swap it for
 * an internal one. No cookies are stored or sent, the body is capped, and the
 * whole request has a deadline.
 */

export const LINK_PREVIEW_USER_AGENT = 'VoidLinkLinkPreview/1.0';
export const LINK_PREVIEW_MAX_REDIRECTS = 3;
export const LINK_PREVIEW_LIMITS = {
  html: { maxBytes: 256 * 1024, timeoutMs: 6_000 },
  image: { maxBytes: 2 * 1024 * 1024, timeoutMs: 6_000 },
} as const;

export type LinkPreviewErrorCode =
  | 'invalid-url'
  | 'blocked-address'
  | 'dns-failed'
  | 'too-many-redirects'
  | 'bad-protocol'
  | 'http-error'
  | 'too-large'
  | 'bad-content-type'
  | 'timeout'
  | 'network';

export class LinkPreviewError extends Error {
  constructor(
    public readonly code: LinkPreviewErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'LinkPreviewError';
  }
}

export type ResolvedAddress = { address: string; family: 4 | 6 };
export type LookupFn = (hostname: string) => Promise<ResolvedAddress[]>;
export type TransportRequest = (
  url: URL,
  address: ResolvedAddress,
  limits: RequestLimits,
) => Promise<HttpResponseLike>;

export interface RequestLimits {
  maxBytes: number;
  timeoutMs: number;
}

export interface HttpResponseLike {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

export interface FetchOptions {
  lookup?: LookupFn;
  transport?: TransportRequest;
  maxRedirects?: number;
}

// ── IP address checks ──────────────────────────────────────────────────────

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    value = value * 256 + n;
  }
  return value;
}

function inIpv4Range(value: number, base: string, prefix: number): boolean {
  const baseValue = ipv4ToInt(base);
  if (baseValue === null) return true;
  const shift = 32 - prefix;
  return Math.floor(value / 2 ** shift) === Math.floor(baseValue / 2 ** shift);
}

/** Ranges that must never be fetched: internal, local, link-local and tailnet. */
const BLOCKED_IPV4: Array<[string, number]> = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT, including Tailscale 100.x
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, including cloud metadata 169.254.169.254
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved and broadcast
];

function isBlockedIpv4Value(value: number): boolean {
  return BLOCKED_IPV4.some(([base, prefix]) => inIpv4Range(value, base, prefix));
}

function ipv6ToHextets(ip: string): number[] | null {
  let address = ip.toLowerCase();
  const zone = address.indexOf('%');
  if (zone !== -1) address = address.slice(0, zone);
  const v4Match = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address);
  if (v4Match) {
    const v4 = ipv4ToInt(v4Match[1]!);
    if (v4 === null) return null;
    const hi = Math.floor(v4 / 65_536).toString(16);
    const lo = (v4 % 65_536).toString(16);
    address = `${address.slice(0, -v4Match[1]!.length)}${hi}:${lo}`;
  }
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const parseGroups = (part: string): string[] => (part === '' ? [] : part.split(':'));
  let groups: string[];
  if (halves.length === 2) {
    const left = parseGroups(halves[0]!);
    const right = parseGroups(halves[1]!);
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    groups = [...left, ...Array.from({ length: missing }, () => '0'), ...right];
  } else {
    groups = parseGroups(address);
  }
  if (groups.length !== 8) return null;
  const hextets: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    hextets.push(parseInt(group, 16));
  }
  return hextets;
}

function isBlockedIpv6(hextets: number[]): boolean {
  const [h0, h1, h2, h3, h4, h5, h6, h7] = hextets as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const embeddedV4 = h6 * 65_536 + h7;
  // ::ffff:a.b.c.d (IPv4-mapped) and ::a.b.c.d (IPv4-compatible) hide an IPv4 address.
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0) {
    if (h5 === 0xffff) return isBlockedIpv4Value(embeddedV4);
    return true; // ::, ::1 and IPv4-compatible forms
  }
  // 64:ff9b::/96 (well-known NAT64 prefix) carries an IPv4 address.
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    return isBlockedIpv4Value(embeddedV4);
  }
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0x0001) return true; // local-use NAT64
  if ((h0 & 0xfe00) === 0xfc00) return true; // unique local, including tailnet fd7a:...
  if ((h0 & 0xffc0) === 0xfe80) return true; // link-local
  if ((h0 & 0xff00) === 0xff00) return true; // multicast
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return true; // discard-only
  if (h0 === 0x2001 && h1 === 0x0db8) return true; // documentation
  if (h0 === 0x2001 && h1 === 0x0000) return true; // Teredo
  if (h0 === 0x2002) return true; // 6to4
  // Only global unicast (2000::/3) is allowed; everything else is refused.
  return (h0 & 0xe000) !== 0x2000;
}

/** True when the address must not be fetched (internal, local, link-local, tailnet). */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const value = ipv4ToInt(address);
    return value === null ? true : isBlockedIpv4Value(value);
  }
  if (family === 6) {
    const hextets = ipv6ToHextets(address);
    return hextets === null ? true : isBlockedIpv6(hextets);
  }
  return true;
}

function stripBrackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}

function parseUrl(raw: string): URL {
  if (raw.length > LINK_PREVIEW_MAX_URL_LENGTH) {
    throw new LinkPreviewError('invalid-url', 'The link is too long for a preview');
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new LinkPreviewError('invalid-url', 'The link is not valid');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new LinkPreviewError('bad-protocol', 'Only http and https links get a preview');
  }
  if (url.username || url.password) {
    throw new LinkPreviewError('invalid-url', 'Links with a user name or password are not fetched');
  }
  if (!url.hostname) throw new LinkPreviewError('invalid-url', 'The link has no host');
  return url;
}

async function defaultLookup(hostname: string): Promise<ResolvedAddress[]> {
  const rows = await dnsLookup(hostname, { all: true, verbatim: true });
  return rows.map((row) => ({
    address: row.address,
    family: row.family === 6 ? 6 : 4,
  }));
}

/**
 * Resolves the host and checks every answer. Any blocked answer refuses the
 * whole host, so a public name that also lists a private address cannot be used.
 */
export async function resolveCheckedAddress(
  url: URL,
  lookup: LookupFn = defaultLookup,
): Promise<ResolvedAddress> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new LinkPreviewError('bad-protocol', 'Only http and https links get a preview');
  }
  if (url.username || url.password) {
    throw new LinkPreviewError('invalid-url', 'Links with a user name or password are not fetched');
  }
  if (url.href.length > LINK_PREVIEW_MAX_URL_LENGTH) {
    throw new LinkPreviewError('invalid-url', 'The link is too long for a preview');
  }
  const host = stripBrackets(url.hostname);
  if (!host) throw new LinkPreviewError('invalid-url', 'The link has no host');

  const literal = isIP(host);
  if (literal !== 0) {
    if (isBlockedAddress(host)) {
      throw new LinkPreviewError('blocked-address', 'The link points to a private or local address');
    }
    return { address: host, family: literal === 6 ? 6 : 4 };
  }

  let answers: ResolvedAddress[];
  try {
    answers = await lookup(host);
  } catch {
    throw new LinkPreviewError('dns-failed', 'The site name did not resolve');
  }
  if (!answers || answers.length === 0) {
    throw new LinkPreviewError('dns-failed', 'The site name did not resolve');
  }
  for (const answer of answers) {
    const address = stripBrackets(answer.address);
    if (isBlockedAddress(address)) {
      throw new LinkPreviewError('blocked-address', 'The link points to a private or local address');
    }
  }
  const first = answers[0]!;
  return { address: stripBrackets(first.address), family: first.family === 6 ? 6 : 4 };
}

/**
 * One HTTP(S) GET, with the socket pinned to `address` (which already passed
 * the SSRF check). The URL host still drives the Host header and TLS SNI.
 * No cookie header is sent; a `Set-Cookie` reply is ignored by the caller.
 */
export function requestOnce(
  url: URL,
  address: ResolvedAddress,
  limits: RequestLimits,
): Promise<HttpResponseLike> {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const hostname = stripBrackets(url.hostname);
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      action();
    };

    const pinnedLookup = ((
      _hostname: string,
      options: { all?: boolean } | number | undefined,
      callback: (...args: unknown[]) => void,
    ) => {
      if (typeof options === 'object' && options !== null && options.all) {
        callback(null, [{ address: address.address, family: address.family }]);
      } else {
        callback(null, address.address, address.family);
      }
    }) as unknown as http.RequestOptions['lookup'];

    let request: http.ClientRequest;
    try {
      request = transport.request(
        {
          protocol: url.protocol,
          hostname,
          port: url.port || undefined,
          path: `${url.pathname}${url.search}`,
          method: 'GET',
          headers: {
            'User-Agent': LINK_PREVIEW_USER_AGENT,
            Accept: 'text/html,application/xhtml+xml;q=0.9,image/*;q=0.8',
            'Accept-Language': 'en',
          },
          lookup: pinnedLookup,
        },
        (response) => {
          const status = response.statusCode ?? 0;
          const declared = Number(response.headers['content-length']);
          if (Number.isFinite(declared) && declared > limits.maxBytes) {
            response.destroy();
            request.destroy();
            finish(() => reject(new LinkPreviewError('too-large', 'The reply is too large')));
            return;
          }
          const chunks: Buffer[] = [];
          let total = 0;
          response.on('data', (chunk: Buffer) => {
            total += chunk.length;
            if (total > limits.maxBytes) {
              response.destroy();
              request.destroy();
              finish(() => reject(new LinkPreviewError('too-large', 'The reply is too large')));
              return;
            }
            chunks.push(chunk);
          });
          response.on('end', () => {
            finish(() => resolve({ status, headers: response.headers, body: Buffer.concat(chunks) }));
          });
          response.on('error', (error) => {
            finish(() => reject(new LinkPreviewError('network', error.message)));
          });
        },
      );
    } catch (error) {
      reject(
        new LinkPreviewError('network', error instanceof Error ? error.message : 'Request failed'),
      );
      return;
    }

    timer = setTimeout(() => {
      request.destroy();
      finish(() => reject(new LinkPreviewError('timeout', 'The site took too long to answer')));
    }, limits.timeoutMs);
    request.on('error', (error) => {
      finish(() => reject(new LinkPreviewError('network', error.message)));
    });
    request.end();
  });
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export interface SafeFetchResult {
  url: URL;
  contentType: string;
  body: Buffer;
}

/**
 * GETs one public resource and follows up to `maxRedirects` redirects. Each
 * hop is checked and resolved again before it is called.
 */
export async function fetchSafeResource(
  rawUrl: string,
  limits: RequestLimits,
  acceptContentType: (contentType: string) => boolean,
  options: FetchOptions = {},
): Promise<SafeFetchResult> {
  const lookup = options.lookup ?? defaultLookup;
  const transport = options.transport ?? requestOnce;
  const maxRedirects = options.maxRedirects ?? LINK_PREVIEW_MAX_REDIRECTS;
  let current = parseUrl(rawUrl);

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const address = await resolveCheckedAddress(current, lookup);
    const response = await transport(current, address, limits);

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = firstHeader(response.headers.location);
      if (!location) throw new LinkPreviewError('http-error', 'The redirect has no target');
      if (hop === maxRedirects) {
        throw new LinkPreviewError('too-many-redirects', 'The link redirects too many times');
      }
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw new LinkPreviewError('invalid-url', 'The redirect target is not valid');
      }
      if (next.protocol !== 'http:' && next.protocol !== 'https:') {
        throw new LinkPreviewError('bad-protocol', 'The link redirects to a non-web address');
      }
      current = next;
      continue;
    }

    if (response.status < 200 || response.status >= 300) {
      throw new LinkPreviewError('http-error', `The site answered ${response.status}`);
    }
    const contentType = (firstHeader(response.headers['content-type']) ?? '')
      .split(';')[0]!
      .trim()
      .toLowerCase();
    if (!acceptContentType(contentType)) {
      throw new LinkPreviewError('bad-content-type', 'The link is not a web page');
    }
    return { url: current, contentType, body: response.body };
  }
  throw new LinkPreviewError('too-many-redirects', 'The link redirects too many times');
}

// ── HTML metadata ──────────────────────────────────────────────────────────

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, code: string) => {
    const lower = code.toLowerCase();
    if (lower === 'amp') return '&';
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    if (lower === 'nbsp') return ' ';
    try {
      const point = lower.startsWith('#x')
        ? parseInt(lower.slice(2), 16)
        : parseInt(lower.slice(1), 10);
      if (!Number.isFinite(point) || point < 0 || point > 0x10ffff) return match;
      return String.fromCodePoint(point);
    } catch {
      return match;
    }
  });
}

function cleanText(raw: string | undefined, max: number): string | null {
  if (!raw) return null;
  const text = decodeEntities(raw)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  return text.slice(0, max).trim() || null;
}

function parseAttributes(tag: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const pattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  for (const match of tag.matchAll(pattern)) {
    const key = match[1]!.toLowerCase();
    if (attrs.has(key)) continue;
    attrs.set(key, match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

export interface ParsedPageMeta {
  title: string | null;
  description: string | null;
  siteName: string | null;
  imageUrl: string | null;
}

/** Reads Open Graph (with simple fallbacks) from an HTML page. */
export function parsePreviewHtml(html: string, pageUrl: URL): ParsedPageMeta {
  const meta = new Map<string, string>();
  // Quoted attribute values may contain `>` (for example "A > B"), so the tag
  // pattern steps over quoted runs instead of stopping at the first `>`.
  for (const match of html.matchAll(/<meta\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi)) {
    const attrs = parseAttributes(match[0]);
    const key = (attrs.get('property') ?? attrs.get('name') ?? '').toLowerCase();
    const content = attrs.get('content');
    if (!key || content === undefined) continue;
    if (!meta.has(key)) meta.set(key, content);
  }

  let title = meta.get('og:title') ?? meta.get('twitter:title') ?? null;
  if (!title) {
    const tag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    title = tag ? tag[1]! : null;
  }
  const description =
    meta.get('og:description') ?? meta.get('twitter:description') ?? meta.get('description') ?? null;
  const host = stripBrackets(pageUrl.hostname).replace(/^www\./i, '');
  const siteName = meta.get('og:site_name') ?? host;

  let imageUrl: string | null = null;
  const rawImage =
    meta.get('og:image') ?? meta.get('og:image:url') ?? meta.get('og:image:secure_url') ?? meta.get('twitter:image') ?? null;
  if (rawImage) {
    try {
      const resolved = new URL(decodeEntities(rawImage).trim(), pageUrl);
      if (
        (resolved.protocol === 'http:' || resolved.protocol === 'https:') &&
        resolved.href.length <= LINK_PREVIEW_MAX_URL_LENGTH &&
        !resolved.username &&
        !resolved.password
      ) {
        imageUrl = resolved.href;
      }
    } catch {
      imageUrl = null;
    }
  }

  return {
    title: cleanText(title ?? undefined, 300),
    description: cleanText(description ?? undefined, 600),
    siteName: cleanText(siteName, 120),
    imageUrl,
  };
}

// ── Preview fetch ──────────────────────────────────────────────────────────

const IMAGE_TYPES: Record<string, { extension: string; matches: (bytes: Buffer) => boolean }> = {
  'image/png': {
    extension: 'png',
    matches: (bytes) =>
      bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  'image/jpeg': {
    extension: 'jpg',
    matches: (bytes) => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  },
  'image/gif': {
    extension: 'gif',
    matches: (bytes) => {
      if (bytes.length < 6) return false;
      const header = bytes.subarray(0, 6).toString('latin1');
      return header === 'GIF87a' || header === 'GIF89a';
    },
  },
  'image/webp': {
    extension: 'webp',
    matches: (bytes) =>
      bytes.length >= 12 &&
      bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
      bytes.subarray(8, 12).toString('latin1') === 'WEBP',
  },
};

export interface FetchedPreviewImage {
  bytes: Buffer;
  mimeType: string;
  extension: string;
}

export interface FetchedLinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  siteName: string | null;
  imageUrl: string | null;
  image: FetchedPreviewImage | null;
}

export interface FetchLinkPreviewOptions extends FetchOptions {
  htmlLimits?: RequestLimits;
  imageLimits?: RequestLimits;
}

const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml']);

/**
 * Fetches one link and returns its preview metadata, plus the image bytes when
 * a safe image was found. Any refusal or failure throws `LinkPreviewError`;
 * a failed image only drops the image and keeps the text preview.
 */
export async function fetchLinkPreview(
  rawUrl: string,
  options: FetchLinkPreviewOptions = {},
): Promise<FetchedLinkPreview> {
  const html = await fetchSafeResource(
    rawUrl,
    options.htmlLimits ?? LINK_PREVIEW_LIMITS.html,
    (type) => HTML_TYPES.has(type),
    options,
  );
  const meta = parsePreviewHtml(html.body.toString('utf8'), html.url);

  let image: FetchedPreviewImage | null = null;
  if (meta.imageUrl) {
    try {
      const fetched = await fetchSafeResource(
        meta.imageUrl,
        options.imageLimits ?? LINK_PREVIEW_LIMITS.image,
        (type) => type in IMAGE_TYPES,
        options,
      );
      const spec = IMAGE_TYPES[fetched.contentType];
      if (spec && spec.matches(fetched.body)) {
        image = { bytes: fetched.body, mimeType: fetched.contentType, extension: spec.extension };
      }
    } catch {
      image = null;
    }
  }

  return {
    url: rawUrl,
    title: meta.title,
    description: meta.description,
    siteName: meta.siteName,
    imageUrl: meta.imageUrl,
    image,
  };
}
