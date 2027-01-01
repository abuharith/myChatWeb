// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationDTO } from '@voidlink/shared';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../lib/socket', () => ({
  connectRealtime: vi.fn(),
  disconnectRealtime: vi.fn(),
  getChatSocket: () => null,
  getSignalingSocket: () => null,
}));

vi.mock('../lib/api', () => ({
  api,
  ApiError: class ApiError extends Error {},
}));

vi.mock('./call', () => ({
  bindCallSocket: vi.fn(),
  resetCallSession: vi.fn(),
}));

import { useChatStore } from './chat';

function chat(id: string, overrides: Partial<ConversationDTO> = {}): ConversationDTO {
  return {
    id,
    type: 'DIRECT',
    title: id,
    description: null,
    avatarUrl: null,
    lastMessageAt: null,
    unreadCount: 0,
    myRole: 'MEMBER',
    mutedUntil: null,
pinned: false,
    archived: false,
    saved: false,
    participants: [],
    peer: null,
    lastMessage: null,
    ...overrides,
  };
}

describe('pinned and archived chats in the chat store', () => {
  beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset();
    useChatStore.setState({
      userId: 'me',
      conversations: [],
      archivedConversations: [],
      conversationErrors: {},
      activeId: null,
      error: null,
    });
  });

  it('sorts pinned chats first, then by the newest message', () => {
    const store = useChatStore.getState();
    store.addConversation(chat('old', { lastMessageAt: '2026-12-01T10:00:00.000Z' }));
    store.addConversation(chat('new', { lastMessageAt: '2026-12-03T10:00:00.000Z' }));
    store.addConversation(
      chat('pinned', { pinned: true, lastMessageAt: '2026-11-01T10:00:00.000Z' }),
    );
    expect(useChatStore.getState().conversations.map((row) => row.id)).toEqual([
      'pinned',
      'new',
      'old',
    ]);
  });

  it('moves a chat between the main and archived lists and closes it when archived', () => {
    const store = useChatStore.getState();
    useChatStore.setState({ activeId: 'c1', conversations: [chat('c1'), chat('c2')] });

    store.addConversation(chat('c1', { archived: true }));
    let state = useChatStore.getState();
    expect(state.conversations.map((row) => row.id)).toEqual(['c2']);
    expect(state.archivedConversations.map((row) => row.id)).toEqual(['c1']);
    expect(state.activeId).toBeNull();

    // Selecting an archived chat and sending in it keeps it open when it moves back.
    useChatStore.setState({ activeId: 'c1' });
    useChatStore.getState().addConversation(chat('c1', { archived: false }));
    state = useChatStore.getState();
    expect(state.conversations.map((row) => row.id)).toEqual(['c1', 'c2']);
    expect(state.archivedConversations).toEqual([]);
    expect(state.activeId).toBe('c1');
  });

  it('pins over REST and applies the returned chat, clearing an old error', async () => {
    useChatStore.setState({
      conversations: [chat('c1')],
      conversationErrors: { c1: 'Old error' },
    });
    api.post.mockResolvedValueOnce({ conversation: chat('c1', { pinned: true }) });

    const ok = await useChatStore.getState().pinConversation('c1', true);

    expect(ok).toBe(true);
    expect(api.post).toHaveBeenCalledWith('/v1/conversations/c1/pin', { pinned: true });
    expect(useChatStore.getState().conversations[0]?.pinned).toBe(true);
    expect(useChatStore.getState().conversationErrors).toEqual({});
  });

  it('records the server message when a pin is refused', async () => {
    useChatStore.setState({ conversations: [chat('c1')] });
    api.post.mockRejectedValueOnce(new Error('You can pin up to 5 chats. Unpin one first.'));

    const ok = await useChatStore.getState().pinConversation('c1', true);

    expect(ok).toBe(false);
    expect(useChatStore.getState().conversationErrors.c1).toBe(
      'You can pin up to 5 chats. Unpin one first.',
    );
  });

  it('archives over REST and moves the chat to the archived list', async () => {
    useChatStore.setState({ conversations: [chat('c1')], activeId: 'c1' });
    api.post.mockResolvedValueOnce({ conversation: chat('c1', { archived: true }) });

    const ok = await useChatStore.getState().archiveConversation('c1', true);

    expect(ok).toBe(true);
    expect(api.post).toHaveBeenCalledWith('/v1/conversations/c1/archive', { archived: true });
    const state = useChatStore.getState();
    expect(state.conversations).toEqual([]);
    expect(state.archivedConversations.map((row) => row.id)).toEqual(['c1']);
    expect(state.activeId).toBeNull();
  });

  it('loads the main list and the archived list together', async () => {
    api.get.mockImplementation(async (path: string) =>
      path === '/v1/conversations?archived=1'
        ? { conversations: [chat('hidden', { archived: true })] }
        : { conversations: [chat('shown')] },
    );

    await useChatStore.getState().loadConversations();

    const state = useChatStore.getState();
    expect(api.get).toHaveBeenCalledWith('/v1/conversations');
    expect(api.get).toHaveBeenCalledWith('/v1/conversations?archived=1');
    expect(state.conversations.map((row) => row.id)).toEqual(['shown']);
    expect(state.archivedConversations.map((row) => row.id)).toEqual(['hidden']);
  });
});
