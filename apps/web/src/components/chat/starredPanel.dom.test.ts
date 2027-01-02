// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { MessageDTO, StarredMessageDTO, StarredMessagesPage } from '@voidlink/shared';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
  api,
  ApiError: class ApiError extends Error {},
}));

vi.mock('../../lib/socket', () => ({
  getChatSocket: () => null,
  getSignalingSocket: () => null,
  connectRealtime: vi.fn(),
  disconnectRealtime: vi.fn(),
}));

import { StarredPanel } from './StarredPanel';
import { useChatStore } from '../../store/chat';
import { useStarredStore } from '../../store/starred';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function message(id: string, conversationId: string, body: string): MessageDTO {
  return {
    id,
    clientId: `client-${id}`,
    conversationId,
    seq: '7',
    type: 'TEXT',
    body,
    encrypted: false,
    sender: {
      id: 'p1',
      username: 'rune',
      displayName: 'Rune',
      avatarUrl: null,
      presence: 'ONLINE',
      lastSeenAt: null,
    },
    replyToId: null,
    replyTo: null,
    reactions: [],
    createdAt: '2026-12-31T10:00:00.000Z',
    editedAt: null,
    forwarded: false,
    pinned: false,
    starred: true,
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

function item(id: string, conversationId: string, conversationName: string, body: string): StarredMessageDTO {
  return {
    message: message(id, conversationId, body),
    conversationId,
    conversationName,
    conversationType: 'DIRECT',
    starredAt: '2026-12-31T10:00:00.000Z',
  };
}

describe('Starred messages panel (WP-F F3)', () => {
  beforeEach(() => {
    api.get.mockReset();
    useStarredStore.getState().reset();
  });

  afterEach(() => {
    cleanup();
    useStarredStore.getState().reset();
  });

  it('lists starred messages with the chat name and jumps to the message', async () => {
    const focusMessage = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ focusMessage });
    const page: StarredMessagesPage = {
      items: [
        item('m1', 'c1', 'Rune', 'the first note'),
        item('m2', 'c2', 'Saved messages', 'a private idea'),
      ],
      hasMore: false,
      nextCursor: null,
    };
    api.get.mockResolvedValue(page);
    const onClose = vi.fn();

    render(React.createElement(StarredPanel, { open: true, onClose }));

    await waitFor(() => expect(screen.getByText('the first note')).toBeTruthy());
    expect(api.get).toHaveBeenCalledWith('/v1/messages/starred?limit=20');
    // Rune is the chat name on one row and the sender on both.
    expect(screen.getAllByText('Rune')).toHaveLength(3);
    expect(screen.getByText('Saved messages')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Open starred message from Rune/ }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => {
      await Promise.resolve();
    });
    expect(focusMessage).toHaveBeenCalledWith('c1', 'm1', '7');
  });

  it('shows an empty state when nothing is starred', async () => {
    api.get.mockResolvedValue({ items: [], hasMore: false, nextCursor: null });
    render(React.createElement(StarredPanel, { open: true, onClose: vi.fn() }));
    await waitFor(() => expect(screen.getByText('No starred messages yet.')).toBeTruthy());
  });

  it('shows the load error and retries', async () => {
    api.get
      .mockRejectedValueOnce(new Error('Could not load starred messages'))
      .mockResolvedValueOnce({
        items: [item('m1', 'c1', 'Rune', 'back again')],
        hasMore: false,
        nextCursor: null,
      });
    render(React.createElement(StarredPanel, { open: true, onClose: vi.fn() }));

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Could not load starred messages'),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    await waitFor(() => expect(screen.getByText('back again')).toBeTruthy());
  });
});
