// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ConversationDTO, MessageDTO, SendAck } from '@voidlink/shared';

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
    get: vi.fn().mockResolvedValue({ messages: [] }),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

import { MessageList } from './MessageList';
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

function message(
  id: string,
  seq: string,
  overrides: Partial<MessageDTO> = {},
): MessageDTO {
  return {
    id,
    clientId: `client-${id}`,
    conversationId: 'c1',
    seq,
    type: 'TEXT',
    body: `body ${id}`,
    encrypted: false,
    sender: me,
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
    status: 'SENT',
    call: null,
    ...overrides,
  };
}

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

/** Captures the ack callback of the message:send emit. */
function captureAck(): (ack: SendAck) => void {
  const call = chatSocket.emit.mock.calls.find((entry: unknown[]) => entry[0] === 'message:send');
  expect(call).toBeTruthy();
  return call![2] as (ack: SendAck) => void;
}

describe('optimistic send (WP-P6)', () => {
  beforeEach(() => {
    chatSocket.emit.mockReset();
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
      activeId: 'c1',
      online: true,
      conversations: [conversation],
      messages: { c1: [] },
      hasMore: { c1: false },
      hasMoreNewer: { c1: false },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      newerErrors: {},
      focus: null,
      replyTarget: null,
      editTarget: null,
      queue: [],
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('shows the bubble at once as Sending, then swaps to the server copy on ack', async () => {
    render(React.createElement(MessageList, { conversation }));

    await act(async () => {
      await useChatStore.getState().send('instant line');
    });

    const sendCall = chatSocket.emit.mock.calls.find(
      (entry: unknown[]) => entry[0] === 'message:send',
    );
    expect(sendCall![1]).toMatchObject({
      conversationId: 'c1',
      type: 'TEXT',
      body: 'instant line',
    });

    // The row is in the thread before the server has answered.
    expect(screen.getByText('instant line')).toBeTruthy();
    const status = screen.getByTestId('delivery-status');
    expect(status.getAttribute('title')).toBe('Sending');
    expect(status.querySelector('svg')?.getAttribute('class')).toContain('animate-spin');
    const pendingRow = document.querySelector('[data-message-id^="temp-"]');
    expect(pendingRow).toBeTruthy();
    expect(pendingRow!.className).toContain('message-enter');

    const ack = captureAck();
    const clientId = (sendCall![1] as { clientId: string }).clientId;
    await act(async () => {
      ack({ ok: true, message: message('m9', '9', { body: 'instant line', clientId }) });
    });

    expect(document.querySelector('[data-message-id^="temp-"]')).toBeNull();
    const settledRow = document.querySelector('[data-message-id="m9"]');
    expect(settledRow).toBeTruthy();
    expect(settledRow!.className).not.toContain('message-enter');
    expect(screen.getByTestId('delivery-status').getAttribute('title')).toBe('Sent');
    expect(screen.getByText('instant line')).toBeTruthy();
  });

  it('keeps the row and offers Retry when the server refuses it', async () => {
    render(React.createElement(MessageList, { conversation }));

    await act(async () => {
      await useChatStore.getState().send('will fail');
    });
    expect(screen.getByText('will fail')).toBeTruthy();

    const ack = captureAck();
    await act(async () => {
      ack({ ok: false, error: 'Message not delivered' });
    });

    expect(screen.getByRole('alert').textContent).toBe('Message not delivered');
    expect(screen.getByTestId('delivery-status').getAttribute('title')).toBe('Not sent');
    expect(screen.getByText('will fail')).toBeTruthy();
    const retry = screen.getByRole('button', { name: 'Retry' });
    expect(retry.className).toContain('min-h-11');
  });
});
