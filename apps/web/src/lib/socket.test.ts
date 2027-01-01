// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeSocket {
  path: string;
  options: Record<string, unknown>;
  connected: boolean;
  auth: Record<string, unknown>;
  listeners: Map<string, Set<(...args: unknown[]) => void>>;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  removeAllListeners: ReturnType<typeof vi.fn>;
  on: (event: string, handler: (...args: unknown[]) => void) => void;
  trigger: (event: string, ...args: unknown[]) => void;
}

const mockState = vi.hoisted(() => {
  const sockets: FakeSocket[] = [];
  const makeSocket = (path: string, options: Record<string, unknown>): FakeSocket => {
    const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
    const socket: FakeSocket = {
      path,
      options,
      connected: false,
      auth: {},
      listeners,
      connect: vi.fn(() => {
        socket.connected = true;
      }),
      disconnect: vi.fn(() => {
        socket.connected = false;
      }),
      removeAllListeners: vi.fn(() => {
        listeners.clear();
      }),
      on: (event, handler) => {
        const set = listeners.get(event) ?? new Set();
        set.add(handler);
        listeners.set(event, set);
      },
      trigger: (event, ...args) => {
        for (const handler of [...(listeners.get(event) ?? [])]) handler(...args);
      },
    };
    return socket;
  };
  return {
    sockets,
    io: vi.fn((path: string, options: Record<string, unknown>) => {
      const socket = makeSocket(path, options);
      sockets.push(socket);
      return socket;
    }),
    refreshSession: vi.fn(),
  };
});

vi.mock('socket.io-client', () => ({ io: mockState.io }));
vi.mock('./api', () => ({ refreshSession: mockState.refreshSession }));

import { connectRealtime, disconnectRealtime } from './socket';

function handlers() {
  return {
    onMessage: vi.fn(),
    onMessageUpdate: vi.fn(),
    onMessageDeleted: vi.fn(),
    onMessageRestored: vi.fn(),
    onMessageStarred: vi.fn(),
    onReactionUpdated: vi.fn(),
    onReceipt: vi.fn(),
    onTyping: vi.fn(),
    onConversation: vi.fn(),
    onConversationUpdate: vi.fn(),
    onConversationRemoved: vi.fn(),
    onStory: vi.fn(),
    onStoryExpired: vi.fn(),
    onPresence: vi.fn(),
    onPresenceSnapshot: vi.fn(),
    onConnectionChange: vi.fn(),
    onSessionRevoked: vi.fn(),
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('realtime socket backoff and reconnect state', () => {
  beforeEach(() => {
    mockState.sockets.length = 0;
    mockState.io.mockClear();
    mockState.refreshSession.mockReset();
    disconnectRealtime();
  });

  afterEach(() => {
    disconnectRealtime();
  });

  it('uses exponential backoff with jitter capped at 30 seconds', () => {
    connectRealtime('token-1', handlers());
    expect(mockState.io).toHaveBeenCalledTimes(3);
    expect(mockState.sockets.map((socket) => socket.path)).toEqual([
      '/chat',
      '/presence',
      '/signaling',
    ]);
    for (const socket of mockState.sockets) {
      expect(socket.options).toMatchObject({
        auth: { token: 'token-1' },
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 30000,
        randomizationFactor: 0.5,
      });
    }
  });

  it('reports reconnecting on a dropped connection and online after connect', () => {
    const next = handlers();
    connectRealtime('token-1', next);
    const chat = mockState.sockets[0]!;

    chat.trigger('connect');
    expect(next.onConnectionChange).toHaveBeenLastCalledWith(true, false);

    chat.trigger('disconnect', 'transport close');
    expect(next.onConnectionChange).toHaveBeenLastCalledWith(false, true);

    chat.trigger('connect');
    expect(next.onConnectionChange).toHaveBeenLastCalledWith(true, false);
  });

  it('shows offline when the browser loses network, then reconnecting when it returns', () => {
    const next = handlers();
    connectRealtime('token-1', next);
    const chat = mockState.sockets[0]!;
    chat.connected = false;

    window.dispatchEvent(new Event('offline'));
    expect(next.onConnectionChange).toHaveBeenLastCalledWith(false, false);

    window.dispatchEvent(new Event('online'));
    expect(next.onConnectionChange).toHaveBeenLastCalledWith(false, true);
    expect(chat.connect).toHaveBeenCalled();
  });

  it('rotates the access token and reconnects after an unauthorized handshake', async () => {
    const next = handlers();
    mockState.refreshSession.mockResolvedValueOnce({ accessToken: 'fresh-token' });
    connectRealtime('old-token', next);

    mockState.sockets[0]!.trigger('connect_error', new Error('unauthorized'));
    expect(next.onConnectionChange).toHaveBeenLastCalledWith(false, true);
    await tick();

    expect(mockState.refreshSession).toHaveBeenCalledTimes(1);
    for (const socket of mockState.sockets) {
      expect(socket.auth).toEqual({ token: 'fresh-token' });
      expect(socket.connect).toHaveBeenCalled();
    }
  });

  it('stops on session:revoked and passes the reason up', () => {
    const next = handlers();
    connectRealtime('token-1', next);
    mockState.sockets[0]!.trigger('session:revoked', { reason: 'banned' });

    expect(next.onSessionRevoked).toHaveBeenCalledWith('banned');
    for (const socket of mockState.sockets) {
      expect(socket.disconnect).toHaveBeenCalled();
    }
  });
});
