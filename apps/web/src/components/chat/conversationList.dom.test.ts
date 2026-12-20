// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ConversationList } from './ConversationList';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';
import { useCallStore } from '../../store/call';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

describe('conversation list empty state', () => {
  beforeEach(() => {
    useAuthStore.setState({
      user: {
        id: 'me',
        username: 'me',
        displayName: 'Ashka Vorn',
        email: 'ashka@example.test',
        avatarUrl: null,
        role: 'USER',
        presence: 'ONLINE',
        createdAt: new Date().toISOString(),
      } as never,
    });
    useChatStore.setState({
      conversations: [],
      loadingConversations: false,
      online: true,
      presence: {},
    });
    useCallStore.setState({ phase: 'idle', groupCalls: {} });
  });

  afterEach(() => {
    cleanup();
  });

  it('offers one clear action to start the first chat', () => {
    const onNew = vi.fn();
    render(React.createElement(ConversationList, { onSearch: vi.fn(), onNew }));

    expect(screen.getByText('No conversations yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start a chat' }));
    expect(onNew).toHaveBeenCalledTimes(1);
  });
});
