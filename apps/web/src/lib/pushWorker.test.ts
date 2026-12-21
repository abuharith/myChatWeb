import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

// Runs `public/sw.js` in a sandbox with a fake service worker scope, so the
// push and notification-click handlers are checked without a browser.

const PUBLIC = resolve(__dirname, '../../public');
const workerSource = readFileSync(resolve(PUBLIC, 'sw.js'), 'utf8');
const ORIGIN = 'https://voidlink.example';

interface Shown {
  title: string;
  options: {
    body?: string;
    icon?: string;
    badge?: string;
    tag?: string;
    renotify?: boolean;
    data?: { url?: string };
  };
}

interface Sent {
  url: string;
  init?: { method?: string; body?: string };
}

interface FakeClient {
  url: string;
  focus: () => Promise<void>;
  navigate: (url: string) => Promise<void>;
  focused: boolean;
  navigatedTo: string | null;
}

function fakeClient(url: string): FakeClient {
  const client: FakeClient = {
    url,
    focused: false,
    navigatedTo: null,
    focus: async () => {
      client.focused = true;
    },
    navigate: async (next: string) => {
      client.navigatedTo = next;
    },
  };
  return client;
}

function loadWorker(clients: FakeClient[] = []) {
  const listeners = new Map<string, (event: unknown) => void>();
  const shown: Shown[] = [];
  const sent: Sent[] = [];
  const opened: string[] = [];
  let claimed = false;
  let skipped = false;

  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      listeners.set(type, handler);
    },
    skipWaiting: async () => {
      skipped = true;
    },
    clients: {
      claim: async () => {
        claimed = true;
      },
      matchAll: async () => clients,
      openWindow: async (url: string) => {
        opened.push(url);
      },
    },
    registration: {
      showNotification: async (title: string, options: Shown['options']) => {
        shown.push({ title, options });
      },
    },
  };

  const sandbox: Record<string, unknown> = {
    self,
    Intl,
    URL,
    JSON,
    Promise,
    fetch: async (url: string, init?: Sent['init']) => {
      sent.push({ url, init });
      return {};
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(workerSource, sandbox);

  const handle = async (type: string, event: unknown) => {
    const handler = listeners.get(type);
    if (!handler) throw new Error(`no ${type} listener`);
    handler(event);
  };

  return {
    handle,
    shown,
    sent,
    opened,
    clients,
    get claimed() {
      return claimed;
    },
    get skipped() {
      return skipped;
    },
  };
}

function pushEvent(data: { json: () => unknown; text: () => string } | null) {
  const pending: Promise<unknown>[] = [];
  return {
    data,
    waitUntil: (promise: Promise<unknown>) => {
      pending.push(promise);
    },
    settle: () => Promise.all(pending),
  };
}

function clickEvent(url?: string) {
  const pending: Promise<unknown>[] = [];
  let closed = false;
  return {
    notification: {
      data: url === undefined ? undefined : { url },
      close: () => {
        closed = true;
      },
    },
    waitUntil: (promise: Promise<unknown>) => {
      pending.push(promise);
    },
    settle: () => Promise.all(pending),
    get closed() {
      return closed;
    },
  };
}

const jsonData = (value: unknown) => ({
  json: () => value,
  text: () => JSON.stringify(value),
});

describe('service worker push handler', () => {
  it('installs at once and takes control of open pages', async () => {
    const worker = loadWorker();
    const pending: Promise<unknown>[] = [];
    const event = {
      waitUntil: (promise: Promise<unknown>) => {
        pending.push(promise);
      },
    };
    await worker.handle('install', event);
    await worker.handle('activate', event);
    await Promise.all(pending);
    expect(worker.skipped).toBe(true);
    expect(worker.claimed).toBe(true);
  });

  it('shows a message push with the PNG crest, a badge and renotify', async () => {
    const worker = loadWorker();
    const event = pushEvent(
      jsonData({
        title: 'Rune Kael',
        body: 'Meet me at the gate',
        url: '/?conversation=conv1',
        tag: 'conversation:conv1',
        report: { subscriptionId: 'sub1', token: 'tok1' },
      }),
    );
    await worker.handle('push', event);
    await event.settle();

    expect(worker.shown).toHaveLength(1);
    expect(worker.shown[0]).toMatchObject({
      title: 'Rune Kael',
      options: {
        body: 'Meet me at the gate',
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        tag: 'conversation:conv1',
        renotify: true,
        data: { url: '/?conversation=conv1' },
      },
    });

    // The worker also reports the device zone for the subscription it names.
    expect(worker.sent).toHaveLength(1);
    expect(worker.sent[0]?.url).toBe('/v1/push/zone');
    expect(worker.sent[0]?.init?.method).toBe('POST');
    expect(JSON.parse(worker.sent[0]?.init?.body ?? '{}')).toMatchObject({
      subscriptionId: 'sub1',
      token: 'tok1',
    });
  });

  it('does not ask to renotify a notice with no tag', async () => {
    const worker = loadWorker();
    const event = pushEvent(jsonData({ title: 'VoidLink', body: 'Test push' }));
    await worker.handle('push', event);
    await event.settle();

    expect(worker.shown[0]?.options.renotify).toBe(false);
    expect(worker.shown[0]?.options.tag).toBeUndefined();
    expect(worker.shown[0]?.options.data).toEqual({ url: '/' });
    expect(worker.sent).toHaveLength(0);
  });

  it('shows plain text and an empty push with a default title and body', async () => {
    const worker = loadWorker();
    const plain = pushEvent({
      json: () => {
        throw new Error('not JSON');
      },
      text: () => 'Plain hello',
    });
    await worker.handle('push', plain);
    await plain.settle();
    expect(worker.shown[0]).toMatchObject({
      title: 'VoidLink',
      options: { body: 'Plain hello' },
    });

    const empty = pushEvent(null);
    await worker.handle('push', empty);
    await empty.settle();
    expect(worker.shown[1]).toMatchObject({
      title: 'VoidLink',
      options: { body: 'You have a new message.' },
    });
  });
});

describe('service worker notification click', () => {
  it('focuses an open app window and opens the thread it names', async () => {
    const app = fakeClient(`${ORIGIN}/chats`);
    const worker = loadWorker([app]);
    const event = clickEvent('/?conversation=conv1');
    await worker.handle('notificationclick', event);
    await event.settle();

    expect(event.closed).toBe(true);
    expect(app.focused).toBe(true);
    expect(app.navigatedTo).toBe(`${ORIGIN}/?conversation=conv1`);
    expect(worker.opened).toHaveLength(0);
  });

  it('opens a new window and skips other origins and a missing url', async () => {
    const other = fakeClient('https://elsewhere.example/');
    const worker = loadWorker([other]);
    const event = clickEvent();
    await worker.handle('notificationclick', event);
    await event.settle();

    expect(other.focused).toBe(false);
    expect(worker.opened).toEqual([`${ORIGIN}/`]);
  });

  it('opens a new window when the app is not open anywhere', async () => {
    const worker = loadWorker();
    const event = clickEvent('/?conversation=conv2');
    await worker.handle('notificationclick', event);
    await event.settle();

    expect(worker.opened).toEqual([`${ORIGIN}/?conversation=conv2`]);
  });
});

describe('notification images', () => {
  it('ships a 96 px PNG badge with transparency for the status bar', () => {
    const file = resolve(PUBLIC, 'icons/badge-96.png');
    expect(existsSync(file)).toBe(true);
    const bytes = readFileSync(file);
    expect(bytes.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    expect({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }).toEqual({
      width: 96,
      height: 96,
    });
    // Colour type 6: RGBA, so the silhouette sits on a transparent background.
    expect(bytes[25]).toBe(6);
  });
});
