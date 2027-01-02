// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ConversationDTO, MessageDTO } from '@voidlink/shared';

import { MessageList } from './MessageList';
import { Composer } from './Composer';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';
import { api } from '../../lib/api';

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
    status: null,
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

const theirMessage = message('m1', '1', {
  sender: peer,
  body: 'from Rune',
});
const myMessage = message('m2', '2', { body: 'my text' });
const myPhoto = message('m3', '3', {
  type: 'IMAGE',
  body: 'a photo',
  attachments: [],
});
const myEncrypted = message('m4', '4', {
  body: 'ciphertext',
  encrypted: true,
});

function chooseAction(preview: string, label: string) {
  fireEvent.click(screen.getByRole('button', { name: `Message actions for: ${preview}` }));
  fireEvent.click(screen.getByRole('menuitem', { name: label }));
}

function renderThread(messages: MessageDTO[] = [theirMessage, myMessage]) {
  useChatStore.setState({ messages: { c1: messages } });
  return render(
    React.createElement(
      'div',
      null,
      React.createElement(MessageList, { conversation }),
      React.createElement(Composer, { conversation }),
    ),
  );
}

describe('message edit UI', () => {
  beforeEach(() => {
    chatSocket.emit.mockReset();
    vi.mocked(api.patch).mockReset();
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
      messages: { c1: [theirMessage, myMessage, myPhoto, myEncrypted] },
      hasMore: { c1: false },
      hasMoreNewer: { c1: false },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      reactionErrors: {},
      editErrors: {},
      newerErrors: {},
      focus: null,
      replyTarget: null,
      editTarget: null,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('shows Edit only on own plain text messages', () => {
    renderThread([theirMessage, myMessage, myPhoto, myEncrypted]);
    const actionButtons = screen.getAllByRole('button', { name: /^Message actions for:/ });
    expect(actionButtons).toHaveLength(4);
    const editable: string[] = [];
    for (const button of actionButtons) {
      fireEvent.click(button);
      if (screen.queryByRole('menuitem', { name: 'Edit' })) {
        editable.push(button.getAttribute('aria-label') ?? '');
      }
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    }
    expect(editable).toEqual(['Message actions for: my text']);
  });

  it('loads the text into the composer on Edit and Cancel closes the editor', () => {
    renderThread();
    const textarea = screen.getByLabelText('Message text') as HTMLTextAreaElement;
    expect(textarea.value).toBe('');

    chooseAction('my text', 'Edit');

    expect(useChatStore.getState().editTarget).toEqual({
      conversationId: 'c1',
      messageId: 'm2',
    });
    const bar = screen.getByTestId('edit-bar');
    expect(bar.textContent).toContain('Editing message');
    expect(bar.textContent).toContain('my text');
    expect(textarea.value).toBe('my text');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel edit' }));
    expect(useChatStore.getState().editTarget).toBeNull();
    expect(screen.queryByTestId('edit-bar')).toBeNull();
    expect(textarea.value).toBe('');
  });

  it('submits the new text over REST and marks the bubble as edited', async () => {
    const updated = {
      ...myMessage,
      body: 'my new text',
      editedAt: '2026-12-17T10:05:00.000Z',
    };
    vi.mocked(api.patch).mockResolvedValue({ message: updated });

    renderThread();
    chooseAction('my text', 'Edit');
    fireEvent.change(screen.getByLabelText('Message text'), {
      target: { value: 'my new text' },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    });

    expect(api.patch).toHaveBeenCalledWith('/v1/messages/m2', { body: 'my new text' });
    expect(
      chatSocket.emit.mock.calls.some((call: unknown[]) => call[0] === 'message:send'),
    ).toBe(false);
    expect(screen.queryByTestId('edit-bar')).toBeNull();
    expect((screen.getByLabelText('Message text') as HTMLTextAreaElement).value).toBe('');
    expect(screen.getByText('my new text')).toBeTruthy();
    expect(screen.getByText('(edited)')).toBeTruthy();
  });

  it('shows the error under the bubble and keeps the draft when the server refuses', async () => {
    vi.mocked(api.patch).mockRejectedValue(new Error('Only the sender can edit this message'));

    renderThread();
    chooseAction('my text', 'Edit');
    fireEvent.change(screen.getByLabelText('Message text'), {
      target: { value: 'my new text' },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    });

    expect(useChatStore.getState().editErrors.m2).toBe('Only the sender can edit this message');
    expect(screen.getByRole('alert').textContent).toBe('Only the sender can edit this message');
    expect(screen.getByTestId('edit-bar')).toBeTruthy();
    expect((screen.getByLabelText('Message text') as HTMLTextAreaElement).value).toBe(
      'my new text',
    );
  });
});
