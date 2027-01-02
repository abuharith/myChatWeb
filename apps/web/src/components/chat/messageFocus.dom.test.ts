// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import type { ConversationDTO, MessageDTO } from '@voidlink/shared';

import { MessageList } from './MessageList';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function message(id: string): MessageDTO {
  return {
    id,
    clientId: `client-${id}`,
    conversationId: 'c1',
    seq: '42',
    type: 'TEXT',
    body: `body ${id}`,
    encrypted: false,
    sender: null,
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
  };
}

const conversation = {
  id: 'c1',
  type: 'DIRECT',
  title: null,
  description: null,
  avatarUrl: null,
  myRole: 'OWNER' as const,
  mutedUntil: null,
pinned: false,
  archived: false,
  saved: false,
  lastMessageAt: null,
  unreadCount: 0,
  participants: [],
  peer: null,
  lastMessage: null,
} as ConversationDTO;

describe('message list search focus', () => {
  beforeEach(() => {
    (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = vi.fn();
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
      messages: { c1: [message('m1'), message('m2')] },
      hasMore: { c1: false },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      focus: { conversationId: 'c1', messageId: 'm2' },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('centres the focused row, marks it, and consumes the request', () => {
    const { container } = render(React.createElement(MessageList, { conversation }));

    const row = container.querySelector('[data-message-id="m2"]');
    expect(row?.getAttribute('data-focused')).toBe('true');
    expect(container.querySelector('[data-message-id="m1"]')?.getAttribute('data-focused')).toBe(
      null,
    );
    expect(
      (Element.prototype as unknown as { scrollIntoView: ReturnType<typeof vi.fn> })
        .scrollIntoView,
    ).toHaveBeenCalled();
    expect(useChatStore.getState().focus).toBeNull();
  });
});
