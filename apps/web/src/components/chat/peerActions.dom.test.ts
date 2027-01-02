// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ConversationDTO } from '@voidlink/shared';

import { PeerPanel } from './PeerPanel';
import { useChatStore } from '../../store/chat';
import { useAuthStore } from '../../store/auth';
import { api } from '../../lib/api';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

vi.mock('../../lib/socket', () => ({
  getChatSocket: () => null,
  getSignalingSocket: () => null,
  connectRealtime: vi.fn(),
  disconnectRealtime: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
  ApiError: class ApiError extends Error {},
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

const peer = {
  id: 'p1',
  username: 'rune',
  displayName: 'Rune Kael',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
};

function direct(overrides: Partial<ConversationDTO> = {}): ConversationDTO {
  return {
    id: 'c1',
    type: 'DIRECT',
    title: null,
    description: null,
    avatarUrl: null,
    lastMessageAt: null,
    unreadCount: 0,
    myRole: 'OWNER',
    mutedUntil: null,
pinned: false,
    archived: false,
    saved: false,
    participants: [],
    peer,
    lastMessage: null,
    ...overrides,
  };
}

async function renderPanel(conversation: ConversationDTO) {
  await act(async () => {
    render(React.createElement(PeerPanel, { conversation }));
  });
}

describe('chat details pin and archive actions (WP-F F2)', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.get).mockResolvedValue({ media: [], hasMore: false, nextCursor: null });
    useChatStore.setState({
      presence: {},
      conversationErrors: {},
      pinConversation: vi.fn().mockResolvedValue(true),
      archiveConversation: vi.fn().mockResolvedValue(true),
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('pins and archives the chat from the details panel with 44 px buttons', async () => {
    const pinConversation = vi.fn().mockResolvedValue(true);
    const archiveConversation = vi.fn().mockResolvedValue(true);
    useChatStore.setState({ pinConversation, archiveConversation });
    await renderPanel(direct());

    const pinButton = screen.getByRole('button', { name: 'Pin chat' });
    const archiveButton = screen.getByRole('button', { name: 'Archive chat' });
    expect(pinButton.className).toContain('min-h-11');
    expect(archiveButton.className).toContain('min-h-11');

    fireEvent.click(pinButton);
    expect(pinConversation).toHaveBeenCalledWith('c1', true);
    fireEvent.click(archiveButton);
    expect(archiveConversation).toHaveBeenCalledWith('c1', true);
  });

  it('offers Unpin chat on a pinned chat', async () => {
    const pinConversation = vi.fn().mockResolvedValue(true);
    useChatStore.setState({ pinConversation });
    await renderPanel(direct({ pinned: true }));

    fireEvent.click(screen.getByRole('button', { name: 'Unpin chat' }));
    expect(pinConversation).toHaveBeenCalledWith('c1', false);
  });

  it('offers only Unarchive chat on an archived chat', async () => {
    const pinConversation = vi.fn();
    const archiveConversation = vi.fn().mockResolvedValue(true);
    useChatStore.setState({ pinConversation, archiveConversation });
    await renderPanel(direct({ archived: true }));

    expect(screen.queryByRole('button', { name: 'Pin chat' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Archive chat' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Unarchive chat' }));
    expect(archiveConversation).toHaveBeenCalledWith('c1', false);
    expect(pinConversation).not.toHaveBeenCalled();
  });

  it('shows a refused pin message as an alert', async () => {
    useChatStore.setState({
      conversationErrors: { c1: 'You can pin up to 5 chats. Unpin one first.' },
    });
    await renderPanel(direct());

    expect(screen.getByRole('alert').textContent).toContain(
      'You can pin up to 5 chats. Unpin one first.',
    );
  });

  it('marks the chat unread from details and returns to the chat list', async () => {
    const markConversationUnread = vi.fn().mockResolvedValue(true);
    const closeActive = vi.fn();
    useChatStore.setState({ markConversationUnread, closeActive });
    await renderPanel(direct());

    const button = screen.getByRole('button', { name: 'Mark as unread' });
    expect(button.className).toContain('min-h-11');
    await act(async () => {
      fireEvent.click(button);
    });
    expect(markConversationUnread).toHaveBeenCalledWith('c1');
    expect(closeActive).toHaveBeenCalled();
  });

  it('stores a per-chat accent and wallpaper choice on this device only', async () => {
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
    localStorage.clear();
    await renderPanel(direct());

    const emerald = screen.getByRole('button', { name: 'Emerald accent' });
    expect(emerald.className).toContain('min-h-11');
    expect(screen.getByRole('button', { name: 'Violet accent' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(emerald);
    expect(emerald.getAttribute('aria-pressed')).toBe('true');
    const dots = screen.getByRole('button', { name: 'Dots' });
    expect(dots.className).toContain('min-h-11');
    fireEvent.click(dots);
    expect(JSON.parse(localStorage.getItem('voidlink:chat-look:me:c1')!)).toEqual({
      accent: 'emerald',
      wallpaper: 'dots',
    });

    // A different chat starts from the default look.
    cleanup();
    await renderPanel(direct({ id: 'c2' }));
    expect(screen.getByRole('button', { name: 'Violet accent' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'None' }).getAttribute('aria-pressed')).toBe('true');
  });
});
