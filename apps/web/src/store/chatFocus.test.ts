import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageDTO, MessagePage } from '@voidlink/shared';

const apiGet = vi.hoisted(() => vi.fn());
const emit = vi.hoisted(() => vi.fn());

vi.mock('../lib/api', () => ({
  api: { get: apiGet, post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

vi.mock('../lib/socket', () => ({
  connectRealtime: vi.fn(),
  disconnectRealtime: vi.fn(),
  getChatSocket: () => ({ connected: true, emit }),
  getSignalingSocket: () => null,
}));

vi.mock('./call', () => ({
  bindCallSocket: vi.fn(),
  resetCallSession: vi.fn(),
}));

import { useChatStore } from './chat';

function message(id: string, seq: string): MessageDTO {
  return {
    id,
    clientId: `client-${id}`,
    conversationId: 'c1',
    seq,
    type: 'TEXT',
    body: `body ${id}`,
    encrypted: false,
    sender: null,
    replyToId: null,
    createdAt: '2026-12-04T10:00:00.000Z',
    editedAt: null,
    deletedForEveryone: false,
    receipts: [],
    attachments: [],
    viewOnce: false,
    viewedAt: null,
    status: null,
    call: null,
  };
}

const page = (messages: MessageDTO[], hasMore = false): MessagePage => ({ messages, hasMore });

describe('chat store jump-to-message', () => {
  beforeEach(() => {
    apiGet.mockReset();
    emit.mockReset();
    useChatStore.setState({
      userId: 'me',
      conversations: [],
      messages: {},
      hasMore: {},
      loaded: {},
      activeId: null,
      presence: {},
      typing: {},
      online: true,
      loadingConversations: false,
      loadingMessages: false,
      error: null,
      sendErrors: {},
      queue: [],
      focus: null,
    });
  });

  it('flashes an already loaded message without another request', async () => {
    useChatStore.setState({
      messages: { c1: [message('m1', '42')] },
      loaded: { c1: true },
    });

    await useChatStore.getState().focusMessage('c1', 'm1', '42');

    expect(apiGet).not.toHaveBeenCalled();
    expect(useChatStore.getState().focus).toEqual({ conversationId: 'c1', messageId: 'm1' });
    expect(useChatStore.getState().activeId).toBe('c1');
    expect(emit).toHaveBeenCalledWith('conversation:join', { conversationId: 'c1' });
  });

  it('loads the page ending on the hit with before = seq + 1', async () => {
    apiGet.mockResolvedValue(page([message('m0', '41'), message('m1', '42')], true));

    await useChatStore.getState().focusMessage('c1', 'm1', '42');

    expect(apiGet).toHaveBeenCalledWith('/v1/conversations/c1/messages?before=43');
    const state = useChatStore.getState();
    expect(state.messages.c1?.map((row) => row.id)).toEqual(['m0', 'm1']);
    expect(state.hasMore.c1).toBe(true);
    expect(state.loaded.c1).toBe(true);
    expect(state.loadingMessages).toBe(false);
    expect(state.focus?.messageId).toBe('m1');
  });

  it('keeps the newest jump when two pages are in flight', async () => {
    let resolveFirst!: (value: MessagePage) => void;
    apiGet.mockReturnValueOnce(
      new Promise<MessagePage>((resolve) => {
        resolveFirst = resolve;
      }),
    );

    const first = useChatStore.getState().focusMessage('c1', 'old', '10');
    apiGet.mockResolvedValueOnce(page([message('new', '99')]));
    await useChatStore.getState().focusMessage('c1', 'new', '99');

    resolveFirst(page([message('old', '10')]));
    await first;

    const state = useChatStore.getState();
    expect(state.messages.c1?.map((row) => row.id)).toEqual(['new']);
    expect(state.focus?.messageId).toBe('new');
  });

  it('drops the jump when the hit is no longer on the page', async () => {
    apiGet.mockResolvedValue(page([message('m0', '41')]));

    await useChatStore.getState().focusMessage('c1', 'gone', '42');

    expect(useChatStore.getState().focus).toBeNull();
  });

  it('clears the jump when the user picks a conversation', async () => {
    useChatStore.setState({ focus: { conversationId: 'c1', messageId: 'm1' } });

    useChatStore.getState().select('c1');

    expect(useChatStore.getState().focus).toBeNull();
  });

  it('clears the flash marker once it has been consumed', () => {
    useChatStore.setState({ focus: { conversationId: 'c1', messageId: 'm1' } });

    useChatStore.getState().clearFocus();

    expect(useChatStore.getState().focus).toBeNull();
  });
});
