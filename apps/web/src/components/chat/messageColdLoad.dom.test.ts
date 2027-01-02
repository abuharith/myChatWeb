// @vitest-environment jsdom
/**
 * A notification link opens a thread the store has no rows for yet, and the
 * store keeps changing around it (the conversation list, presence, settings).
 * The selectors must hand back the same empty array on every read. A fresh `[]`
 * makes each store change look like new rows, the layout pass sets state again,
 * and React stops the tree with "Maximum update depth exceeded".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import type { ConversationDTO } from '@voidlink/shared';

import { MessageList } from './MessageList';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const conversation = {
  id: 'cold',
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

describe('message list cold load', () => {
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
      messages: {},
      hasMore: {},
      hasMoreNewer: {},
      newerErrors: {},
      loaded: {},
      typing: {},
      sendErrors: {},
      focus: null,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('opens a thread with no stored rows while the store changes', () => {
    const errors = vi.spyOn(console, 'error');
    const { getByText } = render(React.createElement(MessageList, { conversation }));

    // The socket and the conversation list keep updating under the open thread.
    for (let pass = 0; pass < 5; pass += 1) {
      act(() => {
        useChatStore.setState({ online: pass % 2 === 0 });
      });
    }

    expect(getByText('No messages yet')).toBeTruthy();
    const looped = errors.mock.calls
      .map((call) => String(call[0]))
      .filter((text) => text.includes('Maximum update depth'));
    expect(looped).toEqual([]);
  });
});
