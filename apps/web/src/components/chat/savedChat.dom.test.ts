// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import type { ConversationDTO } from '@voidlink/shared';

vi.mock('./SharedMediaPanel', () => ({ SharedMediaPanel: () => null }));

import { PeerPanel } from './PeerPanel';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

describe('Saved messages chat details (WP-F F3)', () => {
  afterEach(() => cleanup());

  it('shows the private note and offers no pin or archive actions for Saved messages', () => {
    const conversation: ConversationDTO = {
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
      participants: [
        {
          id: 'me',
          username: 'me',
          displayName: 'Me',
          avatarUrl: null,
          presence: 'ONLINE',
          lastSeenAt: null,
          role: 'OWNER',
          joinedAt: '2026-12-31T10:00:00.000Z',
        },
      ],
      peer: null,
      lastMessage: null,
    };

    render(React.createElement(PeerPanel, { conversation }));

    expect(screen.getByText('Saved messages')).toBeTruthy();
    expect(screen.getByText('Only you · private notes')).toBeTruthy();
    expect(screen.getByText('Saved')).toBeTruthy();
    expect(screen.getByText(/private chat with yourself/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pin chat' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Archive chat' })).toBeNull();
  });
});
