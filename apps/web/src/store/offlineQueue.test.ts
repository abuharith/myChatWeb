// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentDTO, ConversationDTO, MessageDTO, MessagePage, SendAck } from '@voidlink/shared';

const socketState = vi.hoisted(() => ({
  socket: { connected: true, emit: vi.fn() },
  handlers: null as null | { onConnectionChange: (online: boolean, reconnecting?: boolean) => void },
  connectRealtime: vi.fn(
    (_token: string, handlers: { onConnectionChange: (online: boolean, reconnecting?: boolean) => void }) => {
      socketState.handlers = handlers;
    },
  ),
  disconnectRealtime: vi.fn(),
}));
const apiGet = vi.hoisted(() => vi.fn());

vi.mock('../lib/socket', () => ({
  connectRealtime: (
    token: string,
    handlers: { onConnectionChange: (online: boolean, reconnecting?: boolean) => void },
  ) => socketState.connectRealtime(token, handlers),
  disconnectRealtime: () => socketState.disconnectRealtime(),
  getChatSocket: () => socketState.socket,
  getSignalingSocket: () => null,
}));

vi.mock('../lib/api', () => ({
  api: { get: apiGet, post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  ApiError: class ApiError extends Error {},
}));

vi.mock('./call', () => ({
  bindCallSocket: vi.fn(),
  resetCallSession: vi.fn(),
}));

import { useChatStore } from './chat';

const me = {
  id: 'me',
  username: 'me',
  displayName: 'Me',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
};
const peer = {
  id: 'rune',
  username: 'rune',
  displayName: 'Rune',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
};

const conversation = {
  id: 'c1',
  type: 'DIRECT',
  title: null,
  avatarUrl: null,
  lastMessageAt: null,
  unreadCount: 0,
  participants: [me, peer],
  peer,
  lastMessage: null,
} as ConversationDTO;

function message(id: string, seq: string, overrides: Partial<MessageDTO> = {}): MessageDTO {
  return {
    id,
    clientId: `client-${id}`,
    conversationId: 'c1',
    seq,
    type: 'TEXT',
    body: `body ${id}`,
    encrypted: false,
    sender: peer,
    replyToId: null,
    replyTo: null,
    reactions: [],
    createdAt: '2026-12-04T10:00:00.000Z',
    editedAt: null,
    forwarded: false,
    pinned: false,
    starred: false,
    linkPreviews: [],
    deletedForEveryone: false,
    receipts: [],
    attachments: [],
    viewOnce: false,
    viewedAt: null,
    status: null,
    call: null,
    ...overrides,
  };
}

const attachment: AttachmentDTO = {
  id: 'att-1',
  kind: 'IMAGE',
  mimeType: 'image/png',
  sizeBytes: 100,
  width: 10,
  height: 10,
  durationMs: null,
  blurhash: null,
  waveform: null,
  url: 'https://example.test/photo.png',
  thumbnailUrl: null,
  viewOnce: false,
  openedAt: null,
};

function pendingSends() {
  return socketState.socket.emit.mock.calls
    .filter((call: unknown[]) => call[0] === 'message:send')
    .map((call: unknown[]) => ({
      input: call[1] as { clientId: string; body: string; attachmentIds?: string[] },
      ack: call[2] as (ack: SendAck) => void,
    }));
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function baseState(overrides: Record<string, unknown> = {}) {
  return {
    userId: 'me',
    activeId: 'c1',
    online: true,
    reconnecting: false,
    conversations: [conversation],
    messages: { c1: [] },
    hasMore: { c1: false },
    hasMoreNewer: { c1: false },
    loaded: { c1: true },
    presence: {},
    typing: {},
    pinned: {},
    pinnedErrors: {},
    newerErrors: {},
    sendErrors: {},
    reactionErrors: {},
    editErrors: {},
    pinErrors: {},
    queue: [],
    focus: null,
    replyTarget: null,
    editTarget: null,
    loadingMessages: false,
    loadingConversations: false,
    ...overrides,
  };
}

describe('offline queue and reconnect', () => {
  beforeEach(async () => {
    localStorage.clear();
    socketState.socket.connected = true;
    socketState.socket.emit.mockReset();
    socketState.handlers = null;
    socketState.connectRealtime.mockClear();
    apiGet.mockReset();
    apiGet.mockResolvedValue({ conversations: [] });
    useChatStore.getState().startSession('me', 'token');
    await tick();
    useChatStore.setState(baseState());
  });

  it('queues once, sends in order, and waits for each ack before the next', async () => {
    socketState.socket.connected = false;
    useChatStore.setState({ online: false, reconnecting: true });
    await useChatStore.getState().send('first');
    await useChatStore.getState().send('second');

    let state = useChatStore.getState();
    expect(state.queue.map((item) => item.body)).toEqual(['first', 'second']);
    expect(state.queue).toHaveLength(2);
    expect(JSON.parse(localStorage.getItem('voidlink:queue:me') ?? '[]')).toHaveLength(2);
    expect(socketState.socket.emit).not.toHaveBeenCalled();
    const firstClientId = state.queue[0]!.clientId;

    // Retrying offline must not add a second copy or move the item.
    useChatStore.getState().retry(firstClientId);
    expect(useChatStore.getState().queue.map((item) => item.clientId)).toEqual([
      firstClientId,
      state.queue[1]!.clientId,
    ]);

    socketState.socket.connected = true;
    socketState.handlers!.onConnectionChange(true, false);
    expect(pendingSends()).toHaveLength(1);
    expect(pendingSends()[0]!.input.body).toBe('first');
    expect(useChatStore.getState().queue).toHaveLength(2);

    pendingSends()[0]!.ack({
      ok: true,
      message: message('m1', '1', {
        clientId: firstClientId,
        body: 'first',
        sender: me,
        status: 'SENT',
      }),
    });
    await tick();

    expect(pendingSends()).toHaveLength(2);
    expect(pendingSends()[1]!.input.body).toBe('second');
    const secondClientId = pendingSends()[1]!.input.clientId;
    pendingSends()[1]!.ack({
      ok: true,
      message: message('m2', '2', {
        clientId: secondClientId,
        body: 'second',
        sender: me,
        status: 'SENT',
      }),
    });
    await tick();

    state = useChatStore.getState();
    expect(state.queue).toEqual([]);
    expect(localStorage.getItem('voidlink:queue:me')).toBeNull();
    expect(state.messages.c1?.map((row) => row.id)).toEqual(['m1', 'm2']);
  });

  it('queues uploaded attachments offline and replays them with the same client id', async () => {
    socketState.socket.connected = false;
    useChatStore.setState({ online: false, reconnecting: true });
    await useChatStore.getState().send('', [attachment], { viewOnce: true });
    let state = useChatStore.getState();
    expect(state.queue).toHaveLength(1);
    expect(state.queue[0]?.attachmentIds).toEqual(['att-1']);
    expect(state.queue[0]?.viewOnce).toBe(true);
    expect(state.sendErrors).toEqual({});

    socketState.socket.connected = true;
    socketState.handlers!.onConnectionChange(true, false);
    const send = pendingSends()[0]!;
    expect(send.input.attachmentIds).toEqual(['att-1']);
    send.ack({
      ok: true,
      message: message('m1', '1', {
        clientId: send.input.clientId,
        body: '',
        type: 'IMAGE',
        attachments: [attachment],
        sender: me,
        viewOnce: true,
        status: 'SENT',
      }),
    });
    await tick();
    state = useChatStore.getState();
    expect(state.queue).toEqual([]);
    expect(state.messages.c1?.[0]?.attachments).toHaveLength(1);
  });

  it('shows a refusal as an error and retries the same client id on demand', async () => {
    await useChatStore.getState().send('needs retry');
    const first = pendingSends()[0]!;
    first.ack({ ok: false, error: 'Message not delivered' });
    await tick();

    let state = useChatStore.getState();
    expect(state.queue).toEqual([]);
    expect(state.sendErrors[first.input.clientId]).toBe('Message not delivered');

    useChatStore.getState().retry(first.input.clientId);
    expect(useChatStore.getState().queue).toHaveLength(1);
    expect(useChatStore.getState().sendErrors[first.input.clientId]).toBeUndefined();
    expect(pendingSends()).toHaveLength(2);
    expect(pendingSends()[1]!.input.clientId).toBe(first.input.clientId);

    pendingSends()[1]!.ack({
      ok: true,
      message: message('m1', '1', {
        clientId: first.input.clientId,
        body: 'needs retry',
        sender: me,
        status: 'SENT',
      }),
    });
    await tick();
    state = useChatStore.getState();
    expect(state.queue).toEqual([]);
    expect(state.sendErrors).toEqual({});
    expect(state.messages.c1?.[0]?.id).toBe('m1');
  });

  it('reloads an old stored queue once and replays it after reconnect', async () => {
    localStorage.setItem(
      'voidlink:queue:me',
      JSON.stringify([
        { conversationId: 'c1', clientId: 'old-1', body: 'from storage', queuedAt: 1 },
        { conversationId: 'c1', clientId: 'old-1', body: 'duplicate copy', queuedAt: 2 },
      ]),
    );
    socketState.socket.connected = false;
    apiGet.mockResolvedValueOnce({ conversations: [conversation] });
    useChatStore.getState().startSession('me', 'token');
    await tick();

    let state = useChatStore.getState();
    expect(state.queue).toHaveLength(1);
    expect(state.queue[0]).toMatchObject({
      clientId: 'old-1',
      body: 'from storage',
      type: 'TEXT',
      attachmentIds: [],
    });

    socketState.socket.connected = true;
    socketState.handlers!.onConnectionChange(true, false);
    expect(pendingSends()).toHaveLength(1);
    expect(pendingSends()[0]!.input).toMatchObject({
      clientId: 'old-1',
      body: 'from storage',
      type: 'TEXT',
    });
    pendingSends()[0]!.ack({
      ok: true,
      message: message('m1', '1', {
        clientId: 'old-1',
        body: 'from storage',
        sender: me,
        status: 'SENT',
      }),
    });
    await tick();
    state = useChatStore.getState();
    expect(state.queue).toEqual([]);
  });

  it('restores missed messages and unread for the open chat on reconnect', async () => {
    apiGet.mockResolvedValueOnce({ conversations: [] });
    useChatStore.getState().startSession('me', 'token');
    await tick();

    apiGet.mockReset();
    apiGet.mockImplementation(async (url: string) => {
      if (url === '/v1/conversations') return { conversations: [{ ...conversation, unreadCount: 2 }] };
      if (url === '/v1/conversations/c1/messages?after=1') {
        return { messages: [message('m2', '2'), message('m3', '3')], hasMore: false } satisfies MessagePage;
      }
      throw new Error(`unexpected ${url}`);
    });

    socketState.handlers!.onConnectionChange(false, true);
    expect(useChatStore.getState().reconnecting).toBe(true);
    expect(apiGet).not.toHaveBeenCalled();

    useChatStore.setState(
      baseState({
        online: false,
        reconnecting: true,
        activeId: 'c1',
        messages: { c1: [message('m1', '1')] },
        loaded: { c1: true },
      }),
    );
    socketState.socket.emit.mockReset();
    socketState.handlers!.onConnectionChange(true, false);
    await tick();
    await tick();

    const state = useChatStore.getState();
    expect(state.online).toBe(true);
    expect(state.reconnecting).toBe(false);
    expect(state.messages.c1?.map((row) => row.id)).toEqual(['m1', 'm2', 'm3']);
    expect(state.conversations[0]?.unreadCount).toBe(0);
    expect(apiGet).toHaveBeenCalledWith('/v1/conversations');
    expect(apiGet).toHaveBeenCalledWith('/v1/conversations/c1/messages?after=1');
    expect(socketState.socket.emit).toHaveBeenCalledWith('message:read', { conversationId: 'c1' });
  });
});
