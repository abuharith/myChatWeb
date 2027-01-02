// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationDTO, MessageDTO } from '@voidlink/shared';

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

function message(overrides: Partial<MessageDTO> = {}): MessageDTO {
  return {
    id: 'm1',
    clientId: 'client-m1',
    conversationId: 'c1',
    seq: '1',
    type: 'TEXT',
    body: 'a note',
    encrypted: false,
    sender: null,
    replyToId: null,
    replyTo: null,
    reactions: [],
    createdAt: '2026-12-31T10:00:00.000Z',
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

function chat(overrides: Partial<ConversationDTO> = {}): ConversationDTO {
  return {
    id: 'saved',
    type: 'DIRECT',
    title: 'Saved messages',
    description: null,
    avatarUrl: null,
    lastMessageAt: null,
    unreadCount: 0,
    myRole: 'OWNER',
    mutedUntil: null,
    pinned: false,
    archived: false,
    saved: true,
    participants: [],
    peer: null,
    lastMessage: null,
    ...overrides,
  };
}

describe('starred messages and Saved messages in the chat store', () => {
  beforeEach(() => {
    api.get.mockReset();
    api.post.mockReset();
    useChatStore.setState({
      userId: 'me',
      conversations: [],
      archivedConversations: [],
      messages: { c1: [message()] },
      pinned: { c1: [message()] },
      starErrors: { m1: 'Old error' },
      activeId: null,
      error: null,
    });
  });

  it('stars over REST and updates the open thread and pinned tray', async () => {
    api.post.mockResolvedValueOnce({ message: message({ starred: true }) });

    const ok = await useChatStore.getState().starMessage('m1', true);

    expect(ok).toBe(true);
    expect(api.post).toHaveBeenCalledWith('/v1/messages/m1/star', { starred: true });
    expect(useChatStore.getState().messages.c1?.[0]?.starred).toBe(true);
    expect(useChatStore.getState().pinned.c1?.[0]?.starred).toBe(true);
    expect(useChatStore.getState().starErrors).toEqual({});
  });

  it('records the server message when a star is refused', async () => {
    api.post.mockRejectedValueOnce(new Error('This message cannot be starred'));

    const ok = await useChatStore.getState().starMessage('m1', true);

    expect(ok).toBe(false);
    expect(useChatStore.getState().starErrors.m1).toBe('This message cannot be starred');
  });

  it('applies a private star change from another own tab', () => {
    useChatStore.setState({ starErrors: { m1: 'Old error' } });
    useChatStore.getState().applyStarred({ messageId: 'm1', conversationId: 'c1', starred: true });
    expect(useChatStore.getState().messages.c1?.[0]?.starred).toBe(true);
    expect(useChatStore.getState().pinned.c1?.[0]?.starred).toBe(true);
    expect(useChatStore.getState().starErrors).toEqual({});

    useChatStore.getState().applyStarred({ messageId: 'm1', conversationId: 'c1', starred: false });
    expect(useChatStore.getState().messages.c1?.[0]?.starred).toBe(false);
    expect(useChatStore.getState().pinned.c1?.[0]?.starred).toBe(false);
  });

  it('keeps the reader star when a room message:update arrives with starred false', () => {
    useChatStore.setState({
      messages: { c1: [message({ starred: true })] },
      pinned: { c1: [message({ starred: true })] },
    });
    useChatStore
      .getState()
      .applyMessageUpdate(message({ pinned: true, starred: false, body: 'edited' }));
    expect(useChatStore.getState().messages.c1?.[0]).toMatchObject({
      pinned: true,
      starred: true,
      linkPreviews: [],
      body: 'edited',
    });
    expect(useChatStore.getState().pinned.c1?.[0]?.starred).toBe(true);
  });

  it('opens Saved messages through the server and selects the returned chat', async () => {
    const select = vi.fn();
    useChatStore.setState({ select });
    api.post.mockResolvedValueOnce({ conversation: chat() });

    const ok = await useChatStore.getState().openSaved();

    expect(ok).toBe(true);
    expect(api.post).toHaveBeenCalledWith('/v1/conversations/saved');
    expect(useChatStore.getState().conversations.map((row) => row.id)).toEqual(['saved']);
    expect(select).toHaveBeenCalledWith('saved');
  });

  it('returns false and records the error when Saved messages cannot open', async () => {
    api.post.mockRejectedValueOnce(new Error('Could not open Saved messages'));
    const ok = await useChatStore.getState().openSaved();
    expect(ok).toBe(false);
    expect(useChatStore.getState().error).toBe('Could not open Saved messages');
  });
});
