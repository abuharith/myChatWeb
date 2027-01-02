// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ConversationDTO, MessageDTO } from '@voidlink/shared';

import { MessageList } from './MessageList';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const chatSocket = vi.hoisted(() => ({ connected: true, emit: vi.fn() }));
const apiGet = vi.hoisted(() => vi.fn());

vi.mock('../../lib/socket', () => ({
  getChatSocket: () => chatSocket,
  getSignalingSocket: () => null,
  connectRealtime: vi.fn(),
  disconnectRealtime: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
  ApiError: class ApiError extends Error {},
  api: { get: apiGet, post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

const me = {
  id: 'me',
  username: 'me',
  displayName: 'Me',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
};

const blockedSender = {
  id: 'rune',
  username: 'rune',
  displayName: 'Rune',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
};

const group = {
  id: 'g1',
  type: 'GROUP',
  title: 'Shared Room',
  description: null,
  avatarUrl: null,
  lastMessageAt: '2026-12-04T10:00:00.000Z',
  unreadCount: 0,
  myRole: 'MEMBER',
  mutedUntil: null,
pinned: false,
  archived: false,
  saved: false,
  participants: [me],
  peer: null,
  lastMessage: {
    body: null,
    type: 'TEXT',
    senderId: 'rune',
    createdAt: '2026-12-04T10:00:00.000Z',
    blockedSender: true,
  },
} as ConversationDTO;

function blockedMessage(): MessageDTO {
  return {
    id: 'm1',
    clientId: 'client-m1',
    conversationId: 'g1',
    seq: '1',
    type: 'TEXT',
    body: null,
    encrypted: false,
    sender: null,
    replyToId: null,
    replyTo: null,
    reactions: [],
    forwarded: false,
    pinned: false,
    starred: false,
    linkPreviews: [],
    createdAt: '2026-12-04T10:00:00.000Z',
    editedAt: null,
    deletedForEveryone: false,
    receipts: [],
    attachments: [],
    viewOnce: false,
    viewedAt: null,
    status: null,
    call: null,
    senderBlocked: true,
  };
}

const revealed: MessageDTO = {
  ...blockedMessage(),
  body: 'the hidden line',
  sender: blockedSender,
  senderBlocked: false,
};

describe('blocked sender messages in a group', () => {
  beforeEach(() => {
    apiGet.mockReset();
    chatSocket.emit.mockReset();
    chatSocket.connected = true;
    (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView =
      vi.fn();
    useAuthStore.setState({
      user: {
        id: 'me',
        username: 'me',
        displayName: 'Me',
        email: 'me@voidlink.test',
        role: 'USER',
        avatarUrl: null,
      },
    });
    useChatStore.setState({
      userId: 'me',
      activeId: 'g1',
      online: true,
      conversations: [group],
      messages: { g1: [blockedMessage()] },
      hasMore: { g1: false },
      hasMoreNewer: { g1: false },
      loaded: { g1: true },
      typing: {},
      sendErrors: {},
      reactionErrors: {},
      editErrors: {},
      pinErrors: {},
      pinnedErrors: {},
      pinned: {},
      newerErrors: {},
      focus: null,
      replyTarget: null,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('shows the collapsed label, hides the content and reveals the message on tap', async () => {
    apiGet.mockResolvedValue({ message: revealed });
    render(React.createElement(MessageList, { conversation: group }));

    expect(screen.queryByText('the hidden line')).toBeNull();
    const button = screen.getByRole('button', { name: 'Blocked user, tap to show' });
    // No actions button is exposed for a collapsed row.
    expect(screen.queryByRole('button', { name: /Message actions for/ })).toBeNull();

    fireEvent.click(button);

    await waitFor(() => {
      expect(screen.getByText('the hidden line')).toBeTruthy();
    });
    expect(apiGet).toHaveBeenCalledWith('/v1/messages/m1/reveal');
    expect(screen.queryByRole('button', { name: 'Blocked user, tap to show' })).toBeNull();
  });

  it('does not raise the unread badge or show the preview for a blocked live message', () => {
    useChatStore.setState({
      conversations: [{ ...group, unreadCount: 0, lastMessage: null }],
    });
    useChatStore.getState().receive(blockedMessage());

    const stored = useChatStore.getState().conversations[0]!;
    expect(stored.unreadCount).toBe(0);
    expect(stored.lastMessage).toMatchObject({ body: null, blockedSender: true });
  });
});
