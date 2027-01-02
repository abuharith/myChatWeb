import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Socket } from 'socket.io-client';
import type { MessageDTO } from '@voidlink/shared';
import {
  fetchLinkPreview,
  isBlockedAddress,
  LinkPreviewError,
  requestOnce,
  resolveCheckedAddress,
  type FetchedLinkPreview,
  type HttpResponseLike,
  type LookupFn,
  type ResolvedAddress,
  type TransportRequest,
} from '../src/lib/link-preview';
import { maskBlockedMessage } from '../src/services/dto';
import { linkPreviewImageUrl, verifyLinkPreviewToken } from '../src/lib/media-signing';

// No background fetches in this test file; the tests call the refresh function
// directly with a fake fetcher so they run with no network.
process.env.LINK_PREVIEWS = 'false';

const { default: request } = await import('supertest');
const { io: ioClient } = await import('socket.io-client');
const { createApp } = await import('../src/app');
const { prisma } = await import('../src/lib/prisma');
const { createSocketServers } = await import('../src/sockets');
const { refreshLinkPreviews } = await import('../src/services/link-preview.service');

const app = createApp();
const suffix = Math.random().toString(36).slice(2, 8);
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const PUBLIC_V4: ResolvedAddress = { address: '93.184.216.34', family: 4 };
const PUBLIC_V6: ResolvedAddress = { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 };
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function lookupOf(map: Record<string, ResolvedAddress[]>): LookupFn {
  return async (host) => {
    const rows = map[host];
    if (!rows) throw new Error('ENOTFOUND');
    return rows;
  };
}

function html(body: string, headers: Record<string, string> = {}): HttpResponseLike {
  return {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
    body: Buffer.from(body),
  };
}

function recordingTransport(handler: (url: URL) => HttpResponseLike) {
  const calls: Array<{ url: string; address: string; family: number }> = [];
  const transport: TransportRequest = async (url, address) => {
    calls.push({ url: url.href, address: address.address, family: address.family });
    return handler(url);
  };
  return { transport, calls };
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<LinkPreviewError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(LinkPreviewError);
    expect((error as LinkPreviewError).code).toBe(code);
    return error as LinkPreviewError;
  }
  throw new Error(`expected LinkPreviewError ${code}`);
}

describe('SSRF address checks (WP-F F4)', () => {
  const blocked = [
    '127.0.0.1',
    '127.255.255.254',
    '10.0.0.1',
    '10.255.255.255',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.0.1',
    '192.168.1.254',
    '169.254.169.254',
    '169.254.0.1',
    '100.64.0.1',
    '100.100.100.100',
    '100.127.255.255',
    '0.0.0.0',
    '0.1.2.3',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
    '192.0.2.10',
    '198.18.0.1',
    '::',
    '::1',
    'fc00::1',
    'fd12:3456::1',
    'fd7a:115c:a1e0::1',
    'fe80::1',
    'febf::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:10.0.0.1',
    '64:ff9b::7f00:1',
    '2001:db8::1',
    '2002:7f00:1::1',
    'not-an-ip',
  ];
  const allowed = [
    '93.184.216.34',
    '8.8.8.8',
    '1.1.1.1',
    '100.63.255.255',
    '100.128.0.0',
    '2606:2800:220:1:248:1893:25c8:1946',
    '2606:4700:4700::1111',
    '64:ff9b::5db8:d822',
  ];

  it.each(blocked)('blocks %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each(allowed)('allows %s', (address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });

  it('refuses other schemes, credentials, overlong links and blocked DNS answers', async () => {
    const lookup = lookupOf({
      'public.example': [PUBLIC_V4, PUBLIC_V6],
      'private.example': [{ address: '10.0.0.5', family: 4 }],
      'mixed.example': [PUBLIC_V4, { address: '192.168.1.5', family: 4 }],
      'tailnet.example': [{ address: '100.100.100.100', family: 4 }],
      'metadata.example': [{ address: '169.254.169.254', family: 4 }],
    });
    expect((await resolveCheckedAddress(new URL('https://public.example/'), lookup)).address).toBe(
      '93.184.216.34',
    );
    await expectCode(resolveCheckedAddress(new URL('ftp://public.example/'), lookup), 'bad-protocol');
    await expectCode(
      resolveCheckedAddress(new URL('file:///etc/passwd'), lookup),
      'bad-protocol',
    );
    await expectCode(
      resolveCheckedAddress(new URL('javascript:alert(1)'), lookup),
      'bad-protocol',
    );
    await expectCode(
      resolveCheckedAddress(new URL('https://user:pass@public.example/'), lookup),
      'invalid-url',
    );
    await expectCode(
      resolveCheckedAddress(new URL(`https://public.example/${'a'.repeat(2100)}`), lookup),
      'invalid-url',
    );
    await expectCode(
      resolveCheckedAddress(new URL('http://127.0.0.1/'), lookup),
      'blocked-address',
    );
    await expectCode(resolveCheckedAddress(new URL('http://[::1]/'), lookup), 'blocked-address');
    // A trailing dot normalises to the same loopback literal and is refused too.
    await expectCode(
      resolveCheckedAddress(new URL('http://127.0.0.1./'), lookup),
      'blocked-address',
    );
    for (const host of ['private.example', 'mixed.example', 'tailnet.example', 'metadata.example']) {
      await expectCode(
        resolveCheckedAddress(new URL(`https://${host}/`), lookup),
        'blocked-address',
      );
    }
    await expectCode(
      resolveCheckedAddress(new URL('https://missing.example/'), lookup),
      'dns-failed',
    );
  });
});

describe('SSRF-safe preview fetcher (WP-F F4)', () => {
  it('fetches a public page, parses Open Graph tags and copies the image', async () => {
    const { transport, calls } = recordingTransport((url) => {
      if (url.pathname === '/story') {
        return html(`
          <html><head>
            <title>Ignored title</title>
            <meta property="og:title" content="A &amp; B story">
            <meta property="og:description" content="Short summary">
            <meta property="og:site_name" content="News Site">
            <meta property="og:image" content="/img/og.png">
          </head><body>hello</body></html>
        `);
      }
      if (url.pathname === '/img/og.png') {
        return {
          status: 200,
          headers: { 'content-type': 'image/png' },
          body: PNG_BYTES,
        };
      }
      return { status: 404, headers: {}, body: Buffer.alloc(0) };
    });
    const lookup = lookupOf({ 'news.example': [PUBLIC_V4] });

    const preview = await fetchLinkPreview('https://news.example/story', { lookup, transport });
    expect(preview.title).toBe('A & B story');
    expect(preview.description).toBe('Short summary');
    expect(preview.siteName).toBe('News Site');
    expect(preview.imageUrl).toBe('https://news.example/img/og.png');
    expect(preview.image?.mimeType).toBe('image/png');
    expect(preview.image?.extension).toBe('png');
    expect(preview.image?.bytes.equals(PNG_BYTES)).toBe(true);

    // Both requests were pinned to the address that passed the check.
    expect(calls.map((call) => call.url)).toEqual([
      'https://news.example/story',
      'https://news.example/img/og.png',
    ]);
    expect(calls.every((call) => call.address === '93.184.216.34')).toBe(true);
  });

  it('checks every redirect hop again and refuses a private or non-web target', async () => {
    const lookup = lookupOf({
      'a.example': [PUBLIC_V4],
      'b.example': [PUBLIC_V4],
      'internal.example': [{ address: '127.0.0.1', family: 4 }],
      'tailnet.example': [{ address: '100.64.1.2', family: 4 }],
    });

    const { transport, calls } = recordingTransport((url) => {
      if (url.hostname === 'a.example') {
        return { status: 302, headers: { location: 'https://b.example/page' }, body: Buffer.alloc(0) };
      }
      return html('<title>Final page</title>');
    });
    const preview = await fetchLinkPreview('http://a.example/start', { lookup, transport });
    expect(preview.title).toBe('Final page');
    expect(calls.map((call) => call.url)).toEqual([
      'http://a.example/start',
      'https://b.example/page',
    ]);

    const toPrivate = recordingTransport((url) => {
      if (url.hostname === 'a.example') {
        return {
          status: 302,
          headers: { location: 'http://internal.example/admin' },
          body: Buffer.alloc(0),
        };
      }
      return html('<title>Should not load</title>');
    });
    await expectCode(
      fetchLinkPreview('https://a.example/', { lookup, transport: toPrivate.transport }),
      'blocked-address',
    );
    // The private hop never reached the transport.
    expect(toPrivate.calls.map((call) => call.url)).toEqual(['https://a.example/']);

    const toTailnet = recordingTransport((url) => {
      if (url.hostname === 'a.example') {
        return {
          status: 301,
          headers: { location: 'http://tailnet.example/' },
          body: Buffer.alloc(0),
        };
      }
      return html('<title>Should not load</title>');
    });
    await expectCode(
      fetchLinkPreview('https://a.example/', { lookup, transport: toTailnet.transport }),
      'blocked-address',
    );
    expect(toTailnet.calls).toHaveLength(1);

    const toFile = recordingTransport(() => ({
      status: 302,
      headers: { location: 'file:///etc/passwd' },
      body: Buffer.alloc(0),
    }));
    await expectCode(
      fetchLinkPreview('https://a.example/', { lookup, transport: toFile.transport }),
      'bad-protocol',
    );

    const loop = recordingTransport((url) => ({
      status: 302,
      headers: { location: `https://a.example/loop${url.pathname.length}` },
      body: Buffer.alloc(0),
    }));
    await expectCode(
      fetchLinkPreview('https://a.example/', {
        lookup,
        transport: loop.transport,
        maxRedirects: 2,
      }),
      'too-many-redirects',
    );
    expect(loop.calls).toHaveLength(3);
  });

  it('refuses non-HTML answers and error statuses', async () => {
    const lookup = lookupOf({ 'news.example': [PUBLIC_V4] });
    const json = recordingTransport(() => ({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('{}'),
    }));
    await expectCode(
      fetchLinkPreview('https://news.example/data', { lookup, transport: json.transport }),
      'bad-content-type',
    );

    const missing = recordingTransport(() => ({
      status: 404,
      headers: { 'content-type': 'text/html' },
      body: Buffer.from('not here'),
    }));
    await expectCode(
      fetchLinkPreview('https://news.example/missing', { lookup, transport: missing.transport }),
      'http-error',
    );

    // A text/plain page is not a web page, even with a 200.
    const plain = recordingTransport(() => ({
      status: 200,
      headers: { 'content-type': 'text/plain' },
      body: Buffer.from('<title>Sneaky</title>'),
    }));
    await expectCode(
      fetchLinkPreview('https://news.example/plain', { lookup, transport: plain.transport }),
      'bad-content-type',
    );
  });

  it('falls back to title, description and host name, and drops bad images', async () => {
    const lookup = lookupOf({
      'blog.example': [PUBLIC_V4],
      'www.blog.example': [PUBLIC_V4],
    });
    const { transport } = recordingTransport(() =>
      html(
        '<html><head><title>  Hello &amp; world </title>' +
          '<meta name="description" content="A <b>small</b> page"></head></html>',
      ),
    );
    const preview = await fetchLinkPreview('https://www.blog.example/post', {
      lookup,
      transport,
    });
    expect(preview.title).toBe('Hello & world');
    expect(preview.description).toBe('A small page');
    expect(preview.siteName).toBe('blog.example');
    expect(preview.imageUrl).toBeNull();
    expect(preview.image).toBeNull();

    // An image that is not really an image is dropped; the text preview stays.
    const badImage = recordingTransport((url) => {
      if (url.pathname === '/post') {
        return html(
          '<title>Has a bad image</title><meta property="og:image" content="/bad.png">',
        );
      }
      return {
        status: 200,
        headers: { 'content-type': 'image/png' },
        body: Buffer.from('not a png'),
      };
    });
    const withBad = await fetchLinkPreview('https://blog.example/post', {
      lookup,
      transport: badImage.transport,
    });
    expect(withBad.title).toBe('Has a bad image');
    expect(withBad.imageUrl).toBe('https://blog.example/bad.png');
    expect(withBad.image).toBeNull();

    const scriptImage = recordingTransport((url) => {
      if (url.pathname === '/xss') {
        return html('<title>Link</title><meta property="og:image" content="javascript:alert(1)">');
      }
      return { status: 200, headers: { 'content-type': 'image/png' }, body: PNG_BYTES };
    });
    const noImage = await fetchLinkPreview('https://blog.example/xss', {
      lookup,
      transport: scriptImage.transport,
    });
    expect(noImage.imageUrl).toBeNull();
    expect(noImage.image).toBeNull();
    expect(scriptImage.calls).toHaveLength(1);
  });

  it('enforces the size limit, timeout and no cookies in the real transport', async () => {
    let lastHeaders: Record<string, string | string[] | undefined> = {};
    let requests = 0;
    const server = createHttpServer((req, res) => {
      requests += 1;
      lastHeaders = req.headers;
      if (req.url === '/ok') {
        res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'sid=abc' });
        res.end('<title>ok</title>');
        return;
      }
      if (req.url === '/big') {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.write('a'.repeat(40));
        res.write('b'.repeat(40));
        res.end('c'.repeat(40));
        return;
      }
      if (req.url === '/declared-big') {
        res.writeHead(200, { 'content-type': 'text/html', 'content-length': '999999' });
        res.end('small');
        return;
      }
      if (req.url === '/slow') {
        // Keep the socket open longer than the deadline.
        setTimeout(() => {
          res.end('too late');
        }, 2_000).unref();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const local: ResolvedAddress = { address: '127.0.0.1', family: 4 };
    const limits = { maxBytes: 50, timeoutMs: 1_500 };

    try {
      const ok = await requestOnce(new URL(`${base}/ok`), local, limits);
      expect(ok.status).toBe(200);
      expect(ok.body.toString()).toContain('<title>ok</title>');
      expect(requests).toBe(1);
      expect(lastHeaders.cookie).toBeUndefined();
      expect(lastHeaders.authorization).toBeUndefined();
      expect(lastHeaders['user-agent']).toBe('VoidLinkLinkPreview/1.0');

      await expectCode(requestOnce(new URL(`${base}/big`), local, limits), 'too-large');
      await expectCode(
        requestOnce(new URL(`${base}/declared-big`), local, limits),
        'too-large',
      );
      await expectCode(
        requestOnce(new URL(`${base}/slow`), local, { maxBytes: 50, timeoutMs: 100 }),
        'timeout',
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

type Person = { token: string; id: string; username: string; displayName: string };

let A: Person;
let B: Person;
let C: Person;
const chatIds: string[] = [];
let httpServer: HttpServer;
let port = 0;
const sockets: Socket[] = [];
const testUrls = [
  'https://news.example/story',
  'https://news.example/other',
  'https://bad.example/x',
];

function nextEvent<T>(socket: Socket, event: string, ms = 2_000): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      resolve(null);
    }, ms);
    const handler = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, handler);
  });
}

async function connect(token: string): Promise<Socket> {
  const socket = ioClient(`http://127.0.0.1:${port}/chat`, {
    auth: { token },
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
  });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', (error) => reject(error));
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  return socket;
}

async function person(label: string): Promise<Person> {
  const username = `link_${label}_${suffix}`;
  const displayName = `Link ${label}`;
  const response = await request(app)
    .post('/v1/auth/register')
    .send({
      username,
      displayName,
      email: `${username}@voidlink.test`,
      password: 'voidlink-test-pass',
    })
    .expect(201);
  return {
    token: response.body.data.accessToken as string,
    id: response.body.data.user.id as string,
    username,
    displayName,
  };
}

async function direct(token: string, participantId: string): Promise<string> {
  const response = await request(app)
    .post('/v1/conversations')
    .set(auth(token))
    .send({ type: 'DIRECT', participantId });
  if (response.status !== 201 && response.status !== 200) {
    throw new Error(`direct chat failed with ${response.status}`);
  }
  const id = response.body.data.conversation.id as string;
  if (!chatIds.includes(id)) chatIds.push(id);
  return id;
}

async function send(token: string, conversationId: string, body: string): Promise<MessageDTO> {
  const response = await request(app)
    .post(`/v1/conversations/${conversationId}/messages`)
    .set(auth(token))
    .send({ clientId: crypto.randomUUID(), type: 'TEXT', body })
    .expect(201);
  return response.body.data.message as MessageDTO;
}

async function messages(token: string, conversationId: string): Promise<MessageDTO[]> {
  const response = await request(app)
    .get(`/v1/conversations/${conversationId}/messages`)
    .set(auth(token))
    .expect(200);
  return response.body.data.messages as MessageDTO[];
}

function previewFor(url: string, overrides: Partial<FetchedLinkPreview> = {}): FetchedLinkPreview {
  return {
    url,
    title: `Title for ${url}`,
    description: 'Preview description',
    siteName: 'News',
    imageUrl: null,
    image: null,
    ...overrides,
  };
}

describe('Link previews on messages (WP-F F4)', () => {
  beforeAll(async () => {
    const names = ['a', 'b', 'c'].map((label) => `link_${label}_${suffix}`);
    await prisma.user.deleteMany({ where: { username: { in: names } } });
    await prisma.linkPreviewCache.deleteMany({ where: { url: { in: testUrls } } });
    A = await person('a');
    B = await person('b');
    C = await person('c');

    httpServer = createHttpServer(app);
    createSocketServers(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    port = (httpServer.address() as AddressInfo).port;
  }, 60_000);

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    const ids = [A.id, B.id, C.id];
    const saved = await prisma.conversation.findMany({
      where: {
        type: 'DIRECT',
        participants: { some: { userId: { in: ids } }, every: { userId: { in: ids } } },
      },
      select: { id: true },
    });
    const all = [...new Set([...chatIds, ...saved.map((row) => row.id)])];
    await prisma.linkPreviewCache.deleteMany({ where: { url: { in: testUrls } } });
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.conversation.deleteMany({ where: { id: { in: all } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it('adds previews after a fetch, caches them by URL and pushes message:update', async () => {
    const chatAB = await direct(A.token, B.id);
    const first = await send(
      A.token,
      chatAB,
      'Read https://news.example/story and https://news.example/other.',
    );
    expect(first.linkPreviews).toEqual([]);

    const fetches: string[] = [];
    const images: Array<{ key: string; mime: string }> = [];
    const deps = {
      fetchPreview: async (url: string) => {
        fetches.push(url);
        if (url.endsWith('/story')) {
          return previewFor(url, {
            title: 'Story title',
            description: 'Story summary',
            siteName: 'News Site',
            imageUrl: 'https://news.example/a.png',
            image: { bytes: PNG_BYTES, mimeType: 'image/png', extension: 'png' },
          });
        }
        return previewFor(url, { title: 'Other title', siteName: 'Other site' });
      },
      saveImage: async (key: string, _bytes: Buffer, mime: string) => {
        images.push({ key, mime });
      },
    };

    const socketB = await connect(B.token);
    const updateEvent = nextEvent<MessageDTO>(socketB, 'message:update');
    const result = await refreshLinkPreviews(first.id, deps);
    expect(result.created).toBe(2);
    expect(fetches).toEqual(['https://news.example/story', 'https://news.example/other']);

    const update = await updateEvent;
    expect(update?.id).toBe(first.id);
    expect(update?.linkPreviews).toHaveLength(2);
    expect(update?.starred).toBe(false);

    // B sees both cards; only the story has an image, served by our own route.
    const seen = (await messages(B.token, chatAB)).find((row) => row.id === first.id)!;
    expect(seen.linkPreviews).toHaveLength(2);
    const story = seen.linkPreviews.find((row) => row.url === 'https://news.example/story')!;
    expect(story).toMatchObject({
      title: 'Story title',
      description: 'Story summary',
      siteName: 'News Site',
    });
    expect(story.imageUrl).toMatch(/^\/v1\/link-previews\/[^/]+\/image\?token=/);
    expect(seen.linkPreviews.find((row) => row.url === 'https://news.example/other')?.imageUrl).toBeNull();
    expect(images).toHaveLength(1);
    expect(images[0]?.mime).toBe('image/png');
    expect(images[0]?.key).toMatch(/^link-previews\/.+\.png$/);

    // A second message with the same link uses the cache: no second fetch or image copy.
    const second = await send(B.token, chatAB, 'Again https://news.example/story');
    const cached = await refreshLinkPreviews(second.id, deps);
    expect(cached.created).toBe(1);
    expect(fetches).toEqual(['https://news.example/story', 'https://news.example/other']);
    expect(images).toHaveLength(1);
    const secondSeen = (await messages(A.token, chatAB)).find((row) => row.id === second.id)!;
    expect(secondSeen.linkPreviews[0]?.title).toBe('Story title');
    expect(secondSeen.linkPreviews[0]?.imageUrl).toMatch(/^\/v1\/link-previews\/[^/]+\/image\?token=/);

    const cacheRow = await prisma.linkPreviewCache.findUnique({
      where: { url: 'https://news.example/story' },
    });
    expect(cacheRow?.title).toBe('Story title');
    expect(cacheRow?.failedAt).toBeNull();
  });

  it('lets only the sender remove a preview and hides it for the whole chat', async () => {
    const chatAB = await direct(A.token, B.id);
    const message = await send(A.token, chatAB, 'Look at https://news.example/story');
    await refreshLinkPreviews(message.id, {
      fetchPreview: async (url) => previewFor(url),
      saveImage: async () => {},
    });
    const previewId = (await messages(A.token, chatAB)).find((row) => row.id === message.id)!
      .linkPreviews[0]!.id;

    // A recipient cannot remove it; an outsider learns nothing.
    const byB = await request(app)
      .delete(`/v1/messages/${message.id}/link-preview`)
      .set(auth(B.token))
      .expect(403);
    expect(byB.body.error.message).toBe('Only the sender can remove a link preview');
    await request(app)
      .delete(`/v1/messages/${message.id}/link-preview`)
      .set(auth(C.token))
      .expect(404);

    const removed = await request(app)
      .delete(`/v1/messages/${message.id}/link-preview`)
      .set(auth(A.token))
      .expect(200);
    expect(removed.body.data.message.linkPreviews).toEqual([]);
    expect((await messages(B.token, chatAB)).find((row) => row.id === message.id)?.linkPreviews).toEqual(
      [],
    );

    // The row is kept with removedAt so the preview never comes back.
    const row = await prisma.linkPreview.findUnique({ where: { id: previewId } });
    expect(row?.removedAt).not.toBeNull();
    const again = await refreshLinkPreviews(message.id, {
      fetchPreview: async () => {
        throw new Error('should not fetch after removal');
      },
      saveImage: async () => {},
    });
    expect(again.created).toBe(0);
    expect((await messages(A.token, chatAB)).find((item) => item.id === message.id)?.linkPreviews).toEqual(
      [],
    );

    // A bad or expired token is refused; a valid token for a removed preview is 404.
    await request(app).get(`/v1/link-previews/${previewId}/image?token=bad`).expect(401);
    await request(app).get(`/v1/link-previews/${previewId}/image`).expect(401);
    const validUrl = linkPreviewImageUrl(previewId);
    await request(app).get(validUrl).expect(404);

    // Deleting for everyone leaves no previews to remove.
    await request(app)
      .delete(`/v1/messages/${message.id}`)
      .set(auth(A.token))
      .send({ scope: 'everyone' })
      .expect(200);
    const deleted = await request(app)
      .delete(`/v1/messages/${message.id}/link-preview`)
      .set(auth(A.token))
      .expect(400);
    expect(deleted.body.error.message).toBe('Deleted messages have no link previews');
  });

  it('remembers failed fetches briefly and never retries a fresh failure', async () => {
    const chatAB = await direct(A.token, B.id);
    const first = await send(A.token, chatAB, 'Broken https://bad.example/x');
    let attempts = 0;
    const failing = {
      fetchPreview: async (): Promise<FetchedLinkPreview> => {
        attempts += 1;
        throw new LinkPreviewError('blocked-address', 'private address');
      },
      saveImage: async () => {},
    };
    expect((await refreshLinkPreviews(first.id, failing)).created).toBe(0);
    expect(attempts).toBe(1);
    expect((await messages(A.token, chatAB)).find((row) => row.id === first.id)?.linkPreviews).toEqual(
      [],
    );
    const cacheRow = await prisma.linkPreviewCache.findUnique({
      where: { url: 'https://bad.example/x' },
    });
    expect(cacheRow?.failedAt).not.toBeNull();
    expect(cacheRow?.title).toBeNull();

    const second = await send(B.token, chatAB, 'Same broken https://bad.example/x');
    expect((await refreshLinkPreviews(second.id, failing)).created).toBe(0);
    expect(attempts).toBe(1);

    // Plain messages without a link do nothing at all.
    const plain = await send(A.token, chatAB, 'no links here');
    expect((await refreshLinkPreviews(plain.id, failing)).created).toBe(0);
    expect(attempts).toBe(1);
  });

  it('clears old previews on edit and reuses the cache for a forward', async () => {
    const chatAB = await direct(A.token, B.id);
    const chatAC = await direct(A.token, C.id);
    const message = await send(A.token, chatAB, 'Source https://news.example/story');
    await refreshLinkPreviews(message.id, {
      fetchPreview: async (url) => previewFor(url),
      saveImage: async () => {},
    });
    expect(
      (await messages(A.token, chatAB)).find((row) => row.id === message.id)?.linkPreviews,
    ).toHaveLength(1);

    const edited = await request(app)
      .patch(`/v1/messages/${message.id}`)
      .set(auth(A.token))
      .send({ body: 'Changed my mind, no link.' })
      .expect(200);
    expect(edited.body.data.message.linkPreviews).toEqual([]);
    expect(await prisma.linkPreview.count({ where: { messageId: message.id } })).toBe(0);

    // A forward gets its own preview row from the cache, with no new fetch.
    const source = await send(A.token, chatAB, 'Forward me https://news.example/story');
    let fetches = 0;
    const deps = {
      fetchPreview: async (url: string) => {
        fetches += 1;
        return previewFor(url);
      },
      saveImage: async () => {},
    };
    await refreshLinkPreviews(source.id, deps);
    // The source may have been in the cache from an earlier test; either way
    // the forward below must not add a fetch.
    const fetchesAfterSource = fetches;
    const forwarded = await request(app)
      .post(`/v1/messages/${source.id}/forward`)
      .set(auth(A.token))
      .send({ conversationIds: [chatAC] })
      .expect(200);
    const copy = forwarded.body.data.messages[0] as MessageDTO;
    expect(copy.linkPreviews).toEqual([]);
    expect((await refreshLinkPreviews(copy.id, deps)).created).toBe(1);
    expect(fetches).toBe(fetchesAfterSource);
    const seen = (await messages(C.token, chatAC)).find((row) => row.id === copy.id)!;
    expect(seen.linkPreviews[0]?.url).toBe('https://news.example/story');
  });

  it('hides previews on a blocked sender and signs image links per preview', () => {
    const base = {
      id: 'p1',
      clientId: 'c1',
      conversationId: 'conv1',
      seq: '1',
      type: 'TEXT' as const,
      body: 'https://news.example/story',
      encrypted: false,
      sender: null,
      replyToId: null,
      replyTo: null,
      reactions: [],
      forwarded: false,
      pinned: true,
      starred: true,
      linkPreviews: [
        {
          id: 'p1',
          url: 'https://news.example/story',
          title: 'Story',
          description: null,
          siteName: 'News',
          imageUrl: '/v1/link-previews/p1/image?token=t',
        },
      ],
      createdAt: new Date().toISOString(),
      editedAt: null,
      deletedForEveryone: false,
      receipts: [],
      attachments: [],
      viewOnce: false,
      viewedAt: null,
      status: null,
      call: null,
      senderBlocked: false,
    };
    const masked = maskBlockedMessage(base);
    expect(masked.linkPreviews).toEqual([]);
    expect(masked.pinned).toBe(false);
    expect(masked.starred).toBe(false);

    const token = new URL(linkPreviewImageUrl('p1'), 'http://localhost').searchParams.get(
      'token',
    )!;
    expect(verifyLinkPreviewToken('p1', token)).toBe(true);
    expect(verifyLinkPreviewToken('p2', token)).toBe(false);
    expect(verifyLinkPreviewToken('p1', 'nonsense')).toBe(false);
    expect(verifyLinkPreviewToken('p1', undefined)).toBe(false);
    const expired = new URL(
      linkPreviewImageUrl('p1', -10),
      'http://localhost',
    ).searchParams.get('token')!;
    expect(verifyLinkPreviewToken('p1', expired)).toBe(false);
  });
});
