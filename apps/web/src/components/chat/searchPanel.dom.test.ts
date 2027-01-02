// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ConversationDTO, MessageDTO, MessageSearchHit } from '@voidlink/shared';

const focusMessage = vi.hoisted(() => vi.fn());

vi.mock('../../lib/api', () => ({
  api: {
    get: vi.fn().mockResolvedValue({ hits: [], hasMore: false, nextCursor: null }),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

import { SearchPanel } from './SearchPanel';
import { useChatStore } from '../../store/chat';
import { useSearchStore } from '../../store/search';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function message(overrides: Partial<MessageDTO> = {}): MessageDTO {
  return {
    id: 'm1',
    clientId: 'client-m1',
    conversationId: 'c1',
    seq: '42',
    type: 'TEXT',
    body: 'The monolith answers',
    encrypted: false,
    sender: {
      id: 'peer',
      username: 'peer',
      displayName: 'Rune Kael',
      avatarUrl: null,
      presence: 'ONLINE',
      lastSeenAt: null,
    },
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
    ...overrides,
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

const hit: MessageSearchHit = {
  message: message(),
  snippet: `The \u0001monolith\u0002 answers`,
};

describe('search panel', () => {
  beforeEach(() => {
    useSearchStore.getState().reset();
    useChatStore.setState({
      conversations: [conversation],
      activeId: null,
      focusMessage,
    });
    focusMessage.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders a snippet with the sentinels turned into a mark', () => {
    useSearchStore.setState({ query: 'monolith', hits: [hit] });
    const { container } = render(React.createElement(SearchPanel, { open: true, onClose: vi.fn() }));

    expect(screen.getByRole('dialog', { name: 'Search messages' })).toBeTruthy();
    expect(container.querySelector('mark')?.textContent).toBe('monolith');
    expect(container.textContent).not.toContain('\u0001');
    expect(container.textContent).not.toContain('\u0002');
    expect(container.textContent).toContain('Rune Kael');
  });

  it('closes and asks the chat store to focus the clicked hit', async () => {
    useSearchStore.setState({ query: 'monolith', hits: [hit] });
    const onClose = vi.fn();
    const { container } = render(React.createElement(SearchPanel, { open: true, onClose }));

    fireEvent.click(container.querySelector('li button')!);

    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(focusMessage).toHaveBeenCalledWith('c1', 'm1', '42'));
  });

  it('closes on Escape', () => {
    useSearchStore.setState({ query: 'monolith', hits: [hit] });
    const onClose = vi.fn();
    render(React.createElement(SearchPanel, { open: true, onClose }));

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Search messages' }), {
      key: 'Escape',
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(useSearchStore.getState().query).toBe('');
  });

  it('docks to the phone bottom as a sheet with 44 px controls and a one-line chat filter', () => {
    useSearchStore.setState({ query: 'monolith', hits: [hit] });
    useChatStore.setState({ activeId: 'c1' });
    render(React.createElement(SearchPanel, { open: true, onClose: vi.fn() }));

    const panel = screen.getByTestId('search-panel');
    expect(panel.className).toContain('sheet-phone');
    expect(panel.className).toContain('rounded-t-2xl');

    const close = screen.getByRole('button', { name: 'Close search' });
    expect(close.className).toContain('h-11');
    expect(close.className).toContain('w-11');

    const only = screen.getByRole('button', { name: 'Only this chat' });
    expect(only.className).toContain('whitespace-nowrap');
    expect(only.className).toContain('min-h-11');

    const input = screen.getByRole('searchbox');
    expect(input.className).toContain('focus-visible:shadow-none');
  });

  it('moves focus into the dialog and returns it on close', async () => {
    useSearchStore.setState({ query: 'monolith', hits: [hit] });
    const trigger = document.createElement('button');
    trigger.textContent = 'Open search';
    document.body.appendChild(trigger);
    trigger.focus();

    const { rerender } = render(React.createElement(SearchPanel, { open: true, onClose: vi.fn() }));

    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('searchbox')));

    rerender(React.createElement(SearchPanel, { open: false, onClose: vi.fn() }));
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
});
