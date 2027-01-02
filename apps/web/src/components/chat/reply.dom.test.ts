// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ConversationDTO, MessageDTO, ReplyPreviewDTO } from '@voidlink/shared';

import { MessageList } from './MessageList';
import { Composer } from './Composer';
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
  api: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

const peer = {
  id: 'rune',
  username: 'rune',
  displayName: 'Rune',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
};

function message(
  id: string,
  seq: string,
  senderId: string,
  body: string,
  replyTo: ReplyPreviewDTO | null = null,
): MessageDTO {
  return {
    id,
    clientId: `client-${id}`,
    conversationId: 'c1',
    seq,
    type: 'TEXT',
    body,
    encrypted: false,
    sender: senderId === 'me' ? { ...peer, id: 'me', username: 'me', displayName: 'Me' } : peer,
    replyToId: replyTo?.id ?? null,
    replyTo,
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
  avatarUrl: null,
  lastMessageAt: null,
  unreadCount: 0,
  participants: [peer],
  peer,
  lastMessage: null,
} as ConversationDTO;

const original = message('m1', '1', 'rune', 'the original line');
const reply = message('m2', '2', 'me', 'my answer', {
  id: 'm1',
  seq: '1',
  senderId: 'rune',
  senderName: 'Rune',
  type: 'TEXT',
  body: 'the original line',
  deleted: false,
});

function renderThread() {
  return render(
    React.createElement(
      'div',
      null,
      React.createElement(MessageList, { conversation }),
      React.createElement(Composer, { conversation }),
    ),
  );
}

describe('message reply UI', () => {
  beforeEach(() => {
    chatSocket.emit.mockReset();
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
      messages: { c1: [original, reply] },
      hasMore: { c1: false },
      hasMoreNewer: { c1: false },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      newerErrors: {},
      focus: null,
      replyTarget: null,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('shows the quoted preview and jumps to the original when tapped', () => {
    const { container } = renderThread();
    const quote = screen.getByRole('button', {
      name: 'Replied to Rune: jump to the original message',
    });
    expect(quote.textContent).toContain('the original line');

    const scroll = Element.prototype as unknown as { scrollIntoView: ReturnType<typeof vi.fn> };
    scroll.scrollIntoView.mockClear();

    fireEvent.click(quote);

    expect(scroll.scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    expect(
      container.querySelector('[data-message-id="m1"]')?.getAttribute('data-focused'),
    ).toBe('true');
  });

  it('opens a reply bar on Reply, and Cancel closes it', () => {
    renderThread();
    fireEvent.click(screen.getAllByRole('button', { name: /^Message actions for:/ })[0]!);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reply' }));

    expect(useChatStore.getState().replyTarget).toEqual({
      conversationId: 'c1',
      messageId: 'm1',
    });
    expect(screen.getByTestId('reply-bar').textContent).toContain('Replying to Rune');
    expect(screen.getByTestId('reply-bar').textContent).toContain('the original line');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel reply' }));
    expect(useChatStore.getState().replyTarget).toBeNull();
    expect(screen.queryByTestId('reply-bar')).toBeNull();
  });

  it('sends the reply target with the new message and clears the bar', async () => {
    renderThread();
    fireEvent.click(screen.getAllByRole('button', { name: /^Message actions for:/ })[0]!);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reply' }));

    fireEvent.change(screen.getByLabelText('Message text'), {
      target: { value: 'a fresh answer' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    });

    const sendCall = chatSocket.emit.mock.calls.find(
      (call: unknown[]) => call[0] === 'message:send',
    );
    expect(sendCall).toBeTruthy();
    expect(sendCall![1]).toMatchObject({
      conversationId: 'c1',
      type: 'TEXT',
      body: 'a fresh answer',
      replyToId: 'm1',
    });
    expect(useChatStore.getState().replyTarget).toBeNull();
    expect(screen.queryByTestId('reply-bar')).toBeNull();

    const optimistic = useChatStore
      .getState()
      .messages.c1?.find((row) => row.clientId === (sendCall![1] as { clientId: string }).clientId);
    expect(optimistic?.replyTo).toMatchObject({
      id: 'm1',
      senderName: 'Rune',
      body: 'the original line',
    });
  });
});
