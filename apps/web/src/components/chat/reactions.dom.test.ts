// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ConversationDTO, MessageDTO, ReactionSummaryDTO } from '@voidlink/shared';

import { MessageList } from './MessageList';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const chatSocket = vi.hoisted(() => ({ connected: true, emit: vi.fn() }));

vi.mock('../../lib/socket', () => ({
  getChatSocket: () => chatSocket,
  getSignalingSocket: () => null,
  connectRealtime: vi.fn(),
  disconnectRealtime: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
  ApiError: class ApiError extends Error {},
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

const peer = {
  id: 'rune',
  username: 'rune',
  displayName: 'Rune',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
};

function message(id: string, seq: string, reactions: ReactionSummaryDTO[]): MessageDTO {
  return {
    id,
    clientId: `client-${id}`,
    conversationId: 'c1',
    seq,
    type: 'TEXT',
    body: 'a line worth a reaction',
    encrypted: false,
    sender: peer,
    replyToId: null,
    replyTo: null,
    reactions,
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
  avatarUrl: null,
  lastMessageAt: null,
  unreadCount: 0,
  participants: [peer],
  peer,
  lastMessage: null,
} as ConversationDTO;

const REACTED = message('m1', '1', [
  {
    emoji: '👍',
    count: 2,
    users: [
      { id: 'rune', displayName: 'Rune' },
      { id: 'me', displayName: 'Me' },
    ],
  },
]);

function renderThread() {
  return render(React.createElement(MessageList, { conversation }));
}

describe('message reactions UI', () => {
  beforeEach(() => {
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
      activeId: 'c1',
      online: true,
      conversations: [conversation],
      messages: { c1: [REACTED] },
      hasMore: { c1: false },
      hasMoreNewer: { c1: false },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      reactionErrors: {},
      newerErrors: {},
      focus: null,
      replyTarget: null,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('shows the count, names who reacted on focus, and toggles off when the chip is clicked', () => {
    renderThread();

    const chip = screen.getByRole('button', { name: '👍 2: Rune, Me' });
    expect(chip.getAttribute('title')).toBe('Rune, Me');
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(chip.textContent).toContain('2');

    fireEvent.focus(chip);
    expect(screen.getByRole('tooltip').textContent).toBe('Rune, Me');
    fireEvent.blur(chip);
    expect(screen.queryByRole('tooltip')).toBeNull();

    fireEvent.click(chip);

    const call = chatSocket.emit.mock.calls.find((entry: unknown[]) => entry[0] === 'reaction:toggle');
    expect(call).toBeTruthy();
    expect(call![1]).toEqual({ messageId: 'm1', emoji: '👍' });

    // Optimistic removal of my reaction leaves Rune's count of one.
    const stored = useChatStore.getState().messages.c1![0]!;
    expect(stored.reactions).toEqual([
      { emoji: '👍', count: 1, users: [{ id: 'rune', displayName: 'Rune' }] },
    ]);
  });

  it('opens the emoji picker on React and adds the chosen emoji optimistically', () => {
    renderThread();
    expect(screen.queryByRole('group', { name: 'Pick a reaction' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Message actions for: a line worth a reaction' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'React' }));
    const picker = screen.getByRole('group', { name: 'Pick a reaction' });
    expect(picker.querySelectorAll('button').length).toBe(8);

    fireEvent.click(screen.getByRole('button', { name: 'React with ❤️' }));

    expect(screen.queryByRole('group', { name: 'Pick a reaction' })).toBeNull();
    const call = chatSocket.emit.mock.calls.find((entry: unknown[]) => entry[0] === 'reaction:toggle');
    expect(call![1]).toEqual({ messageId: 'm1', emoji: '❤️' });

    const stored = useChatStore.getState().messages.c1![0]!;
    expect(stored.reactions).toContainEqual({
      emoji: '❤️',
      count: 1,
      users: [{ id: 'me', displayName: 'Me' }],
    });
    expect(screen.getByRole('button', { name: '❤️ 1: Me' })).toBeTruthy();
  });

  it('reverts the optimistic change and shows the error when the server refuses', () => {
    chatSocket.emit.mockImplementation((event: string, _input: unknown, ack?: (result: unknown) => void) => {
      if (event === 'reaction:toggle' && ack) {
        ack({ ok: false, error: 'You cannot react to this account' });
      }
    });

    renderThread();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: '👍 2: Rune, Me' }));
    });

    const stored = useChatStore.getState().messages.c1![0]!;
    expect(stored.reactions).toEqual(REACTED.reactions);
    expect(screen.getByRole('alert').textContent).toBe('You cannot react to this account');
    expect(useChatStore.getState().reactionErrors.m1).toBe('You cannot react to this account');
  });

  it('applies a reaction:updated push for a loaded message', () => {
    renderThread();
    const next: ReactionSummaryDTO[] = [
      { emoji: '🎉', count: 1, users: [{ id: 'rune', displayName: 'Rune' }] },
    ];
    act(() => {
      useChatStore.getState().applyReactionUpdated({ messageId: 'm1', conversationId: 'c1', reactions: next });
    });

    expect(useChatStore.getState().messages.c1![0]!.reactions).toEqual(next);
    expect(screen.getByRole('button', { name: '🎉 1: Rune' })).toBeTruthy();
  });
});
