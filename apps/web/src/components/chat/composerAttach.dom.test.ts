// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ConversationDTO } from '@voidlink/shared';

vi.mock('../../lib/socket', () => ({
  getChatSocket: () => ({ connected: true, emit: vi.fn() }),
  getSignalingSocket: () => null,
  connectRealtime: vi.fn(),
  disconnectRealtime: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
  ApiError: class ApiError extends Error {},
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

vi.mock('../../lib/media', () => ({
  uploadMedia: vi.fn(),
}));

vi.mock('../../hooks/useVoiceRecorder', () => ({
  useVoiceRecorder: () => ({
    recording: false,
    elapsedMs: 0,
    levels: [],
    error: null,
    start: vi.fn(),
    stop: vi.fn(),
    cancel: vi.fn(),
  }),
}));

import { Composer } from './Composer';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const me = {
  id: 'me',
  username: 'me',
  displayName: 'Me',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
};
const peer = {
  id: 'rune',
  username: 'rune',
  displayName: 'Rune',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
};

const conversation = {
  id: 'c1',
  type: 'DIRECT',
  title: null,
  avatarUrl: null,
  lastMessageAt: null,
  unreadCount: 0,
  participants: [me, peer],
  peer,
  lastMessage: null,
} as ConversationDTO;

describe('composer attach menu (D15 follow-up)', () => {
  beforeEach(() => {
    localStorage.clear();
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
      activeId: 'c1',
      online: true,
      conversations: [conversation],
      messages: { c1: [] },
      typing: {},
      sendErrors: {},
      reactionErrors: {},
      editErrors: {},
      focus: null,
      replyTarget: null,
      editTarget: null,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('opens a two-choice menu and hands the picker one kind of file', () => {
    render(React.createElement(Composer, { conversation }));
    const attach = screen.getByRole('button', { name: 'Attach media' });
    expect(attach.getAttribute('aria-haspopup')).toBe('menu');
    expect(attach.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('menu', { name: 'Attach to message' })).toBeNull();

    fireEvent.click(attach);
    expect(attach.getAttribute('aria-expanded')).toBe('true');
    const items = screen.getAllByRole('menuitem');
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      'Photo or video',
      'Document or audio',
    ]);
    for (const item of items) expect(item.className).toContain('min-h-11');

    const input = screen.getByLabelText('Attach media files') as HTMLInputElement;
    const click = vi.spyOn(input, 'click').mockImplementation(() => {});

    fireEvent.click(screen.getByRole('menuitem', { name: /Photo or video/ }));
    expect(input.accept).toBe('image/*,video/*');
    expect(click).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu', { name: 'Attach to message' })).toBeNull();

    fireEvent.click(attach);
    fireEvent.click(screen.getByRole('menuitem', { name: /Document or audio/ }));
    expect(input.accept).toContain('application/pdf');
    expect(click).toHaveBeenCalledTimes(2);

    fireEvent.click(attach);
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Attach to message' }), {
      key: 'Escape',
    });
    expect(screen.queryByRole('menu', { name: 'Attach to message' })).toBeNull();

    fireEvent.click(attach);
    fireEvent.click(screen.getByTestId('attach-backdrop'));
    expect(screen.queryByRole('menu', { name: 'Attach to message' })).toBeNull();
  });
});
