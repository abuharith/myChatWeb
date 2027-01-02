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

describe('mark as unread in the chat store (WP-F F7)', () => {
  beforeEach(() => {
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

  it('calls the unread route and shows at least one badge in the right list', async () => {
    useChatStore.setState({
      conversations: [chat('c1', { unreadCount: 0 })],
      archivedConversations: [chat('c2', { archived: true, unreadCount: 0 })],
    });

    api.post.mockResolvedValueOnce({ conversation: chat('c1', { unreadCount: 0 }) });
    const ok = await useChatStore.getState().markConversationUnread('c1');
    expect(ok).toBe(true);
    expect(api.post).toHaveBeenCalledWith('/v1/conversations/c1/unread', { unread: true });
    expect(useChatStore.getState().conversations[0]?.unreadCount).toBe(1);
    expect(useChatStore.getState().archivedConversations[0]?.unreadCount).toBe(0);

    api.post.mockResolvedValueOnce({ conversation: chat('c2', { archived: true, unreadCount: 0 }) });
    await useChatStore.getState().markConversationUnread('c2');
    expect(useChatStore.getState().archivedConversations[0]?.unreadCount).toBe(1);
  });

  it('keeps a higher real count and records a failure', async () => {
    useChatStore.setState({ conversations: [chat('c1', { unreadCount: 3 })] });
    api.post.mockResolvedValueOnce({ conversation: chat('c1', { unreadCount: 3 }) });
    await useChatStore.getState().markConversationUnread('c1');
    expect(useChatStore.getState().conversations[0]?.unreadCount).toBe(3);

    api.post.mockRejectedValueOnce(new Error('offline'));
    const ok = await useChatStore.getState().markConversationUnread('c1');
    expect(ok).toBe(false);
    expect(useChatStore.getState().conversationErrors.c1).toBe('offline');
  });
});
