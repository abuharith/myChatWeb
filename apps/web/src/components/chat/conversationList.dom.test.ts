// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ConversationDTO } from '@voidlink/shared';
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
    render(React.createElement(ConversationList, { onSearch: vi.fn(), onStarred: vi.fn(), onNew }));

    expect(screen.getByText('No conversations yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start a chat' }));
    expect(onNew).toHaveBeenCalledTimes(1);
  });

  it('uses 44 px header controls, plain timestamps and a mute marker (D18)', () => {
    const future = new Date(Date.now() + 3600_000).toISOString();
    const past = new Date(Date.now() - 3600_000).toISOString();
    const row = {
      type: 'DIRECT' as const,
      title: null,
      description: null,
      avatarUrl: null,
      myRole: 'OWNER' as const,
      mutedUntil: future,
pinned: false,
      archived: false,
      saved: false,
      lastMessageAt: null,
      unreadCount: 0,
      participants: [],
      peer: {
        id: 'p1',
        username: 'rune',
        displayName: 'Rune',
        avatarUrl: null,
        presence: 'ONLINE' as const,
        lastSeenAt: null,
      },
      lastMessage: {
        body: 'hello',
        type: 'TEXT' as const,
        senderId: 'p1',
        createdAt: new Date().toISOString(),
      },
    };
    const conversations: ConversationDTO[] = [
      { ...row, id: 'c1' },
      { ...row, id: 'c2', title: 'Quiet', mutedUntil: past },
    ];
    useChatStore.setState({ conversations, loadingConversations: false });

    render(React.createElement(ConversationList, { onSearch: vi.fn(), onStarred: vi.fn(), onNew: vi.fn() }));

    for (const name of ['Sign out', 'Search messages', 'New conversation']) {
      const button = screen.getByRole('button', { name });
      expect(button.className).toContain('h-11');
      expect(button.className).toContain('w-11');
    }

    // Only the chat with a mute that has not run out shows the marker.
    expect(screen.getAllByRole('img', { name: 'Muted' })).toHaveLength(1);

    const stamps = document.querySelectorAll('span.tabular-nums');
    expect(stamps.length).toBe(2);
    for (const stamp of stamps) expect(stamp.className).not.toContain('font-mono');
  });

  it('shows the Starred, Saved and Archived rows, opens the archived list and marks pinned chats (WP-F F2)', () => {
    const base = {
      type: 'DIRECT' as const,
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
    };
    const select = vi.fn();
    useChatStore.setState({
      conversations: [
        { ...base, id: 'c1', title: 'Main', pinned: true },
        { ...base, id: 'c2', title: 'Other' },
      ],
      archivedConversations: [
        { ...base, id: 'c3', title: 'Hidden', archived: true },
      ],
      loadingConversations: false,
      select,
    });

    render(React.createElement(ConversationList, { onSearch: vi.fn(), onStarred: vi.fn(), onNew: vi.fn() }));

    const scroller = screen.getByTestId('conversation-scroller');
    const controls = within(scroller).getAllByRole('button');
    // The fixed rows sit above every chat: Starred, Saved, then Archived.
    expect(controls[0]?.getAttribute('aria-label')).toBe('Starred messages');
    expect(controls[1]?.getAttribute('aria-label')).toBe('Saved messages');
    expect(controls[2]?.getAttribute('aria-label')).toBe('Archived chats');
    expect(within(scroller).getByText('Main')).toBeTruthy();
    expect(within(scroller).queryByText('Hidden')).toBeNull();
    expect(screen.getAllByRole('img', { name: 'Pinned' })).toHaveLength(1);
    expect(within(scroller).getByRole('button', { name: 'Archived chats' }).textContent).toContain(
      '1',
    );

    fireEvent.click(within(scroller).getByRole('button', { name: 'Archived chats' }));
    expect(screen.getByRole('heading', { name: 'Archived' })).toBeTruthy();
    expect(screen.getByText('Hidden')).toBeTruthy();
    expect(screen.queryByText('Main')).toBeNull();

    // Tapping an archived chat opens it.
    fireEvent.click(screen.getByText('Hidden'));
    expect(select).toHaveBeenCalledWith('c3');

    fireEvent.click(screen.getByRole('button', { name: 'Back to chats' }));
    expect(screen.getByText('Main')).toBeTruthy();
    expect(screen.queryByText('Hidden')).toBeNull();
  });

  it('shows one Saved messages row, hides the saved chat from the normal list and opens it (WP-F F3)', () => {
    const base = {
      type: 'DIRECT' as const,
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
    };
    const select = vi.fn();
    const openSaved = vi.fn().mockResolvedValue(true);
    useChatStore.setState({
      conversations: [
        { ...base, id: 'c1', title: 'Main' },
        {
          ...base,
          id: 'saved',
          title: 'Saved messages',
          saved: true,
          lastMessage: {
            body: 'a note',
            type: 'TEXT' as const,
            senderId: 'me',
            createdAt: new Date().toISOString(),
          },
          lastMessageAt: new Date().toISOString(),
        },
      ],
      archivedConversations: [],
      loadingConversations: false,
      select,
      openSaved,
    });

    const onStarred = vi.fn();
    render(React.createElement(ConversationList, { onSearch: vi.fn(), onStarred, onNew: vi.fn() }));

    const scroller = screen.getByTestId('conversation-scroller');
    // The saved chat has its own row and is not listed a second time.
    expect(within(scroller).getAllByText('Saved messages')).toHaveLength(1);
    expect(within(scroller).getByText('a note')).toBeTruthy();
    fireEvent.click(within(scroller).getByRole('button', { name: 'Saved messages' }));
    expect(select).toHaveBeenCalledWith('saved');
    expect(openSaved).not.toHaveBeenCalled();

    // The Starred row opens the starred view.
    fireEvent.click(within(scroller).getByRole('button', { name: 'Starred messages' }));
    expect(onStarred).toHaveBeenCalledTimes(1);
  });

  it('opens the saved chat through the server when no saved chat exists yet (WP-F F3)', () => {
    const openSaved = vi.fn().mockResolvedValue(true);
    useChatStore.setState({
      conversations: [],
      archivedConversations: [],
      loadingConversations: false,
      openSaved,
    });
    render(React.createElement(ConversationList, { onSearch: vi.fn(), onStarred: vi.fn(), onNew: vi.fn() }));

    fireEvent.click(screen.getByRole('button', { name: 'Saved messages' }));
    expect(openSaved).toHaveBeenCalledTimes(1);
  });
});
