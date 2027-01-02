// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ConversationDTO, MessageDTO } from '@voidlink/shared';

import { MessageList } from './MessageList';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';
import { useToastStore } from '../../store/toast';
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
const rune = {
  id: 'rune',
  username: 'rune',
  displayName: 'Rune',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
};
const sable = {
  id: 'sable',
  username: 'sable',
  displayName: 'Sable',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
};

function message(id: string, seq: string, overrides: Partial<MessageDTO> = {}): MessageDTO {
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
    forwarded: false,
    pinned: false,
    starred: false,
    linkPreviews: [],
    createdAt: '2026-12-04T10:00:00.000Z',
    editedAt: null,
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
  participants: [me, rune],
  peer: rune,
  lastMessage: null,
} as ConversationDTO;

const sableChat = {
  id: 'c2',
  type: 'DIRECT',
  title: null,
  avatarUrl: null,
  lastMessageAt: null,
  unreadCount: 0,
  participants: [me, sable],
  peer: sable,
  lastMessage: null,
} as ConversationDTO;

const groupChat = {
  id: 'g1',
  type: 'GROUP',
  title: 'Forge Crew',
  avatarUrl: null,
  lastMessageAt: null,
  unreadCount: 0,
  participants: [me, rune, sable],
  peer: null,
  lastMessage: null,
} as ConversationDTO;

const myText = message('m1', '1', { body: 'hello there' });
const theirText = message('m2', '2', {
  sender: rune,
  body: 'from Rune',
});
const systemLine = message('m3', '3', { type: 'SYSTEM', body: 'system note' });
const viewOnce = message('m4', '4', { body: 'burns after reading', viewOnce: true });
const encrypted = message('m5', '5', { body: 'ciphertext', encrypted: true });
const existingInSable = message('m9', '9', {
  conversationId: 'c2',
  sender: sable,
  body: 'older line',
});

function renderThread(messages: MessageDTO[] = [myText, theirText]) {
  useChatStore.setState({ messages: { c1: messages } });
  return render(React.createElement(MessageList, { conversation }));
}

describe('message forward UI', () => {
  beforeEach(() => {
    chatSocket.emit.mockReset();
    vi.mocked(api.post).mockReset();
    useToastStore.getState().clear();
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
      conversations: [conversation, sableChat, groupChat],
      messages: { c1: [myText, theirText, systemLine, viewOnce, encrypted] },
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

  it('shows Forward only on forwardable messages and marks a forwarded bubble', () => {
    renderThread([myText, theirText, systemLine, viewOnce, encrypted]);
    const actionButtons = screen.getAllByRole('button', { name: /^Message actions for:/ });
    expect(actionButtons).toHaveLength(5);
    const forwardable: string[] = [];
    for (const button of actionButtons) {
      fireEvent.click(button);
      if (screen.queryByRole('menuitem', { name: 'Forward' })) {
        forwardable.push(button.getAttribute('aria-label') ?? '');
      }
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    }
    expect(forwardable).toEqual([
      'Message actions for: hello there',
      'Message actions for: from Rune',
    ]);

    cleanup();
    const forwardedCopy = message('m6', '6', { body: 'passed on', forwarded: true });
    renderThread([forwardedCopy]);
    expect(screen.getByText('Forwarded')).toBeTruthy();
  });

  it('opens the dialog with other chats only, keeps Forward disabled, and Cancel closes it', () => {
    renderThread();
    fireEvent.click(screen.getByRole('button', { name: 'Message actions for: hello there' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Forward' }));

    const dialog = screen.getByRole('dialog', { name: 'Forward to' });
    expect(dialog).toBeTruthy();
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(2);
    expect(screen.getByRole('checkbox', { name: 'Sable' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Forge Crew' })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Rune' })).toBeNull();

    const confirm = within(dialog).getByRole('button', { name: 'Forward' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Sable' }));
    expect((confirm as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Forward to' })).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('sends the selected chats over REST, closes the dialog and shows the note', async () => {
    const copy = message('m10', '10', {
      conversationId: 'c2',
      body: 'hello there',
      forwarded: true,
    });
    vi.mocked(api.post).mockResolvedValue({ messages: [copy] });

    renderThread([myText]);
    useChatStore.setState({ messages: { c1: [myText], c2: [existingInSable] } });
    fireEvent.click(screen.getByRole('button', { name: 'Message actions for: hello there' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Forward' }));
    const dialog = screen.getByRole('dialog', { name: 'Forward to' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Sable' }));

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Forward' }));
    });

    expect(api.post).toHaveBeenCalledWith('/v1/messages/m1/forward', {
      conversationIds: ['c2'],
    });
    expect(screen.queryByRole('dialog', { name: 'Forward to' })).toBeNull();
    expect(
      useToastStore.getState().toasts.some((item) => item.message === 'Message forwarded.'),
    ).toBe(true);
    expect(useChatStore.getState().messages.c2!.map((row) => row.id)).toEqual(['m9', 'm10']);
  });

  it('shows the error in the dialog and keeps the selection when the server refuses', async () => {
    vi.mocked(api.post).mockRejectedValue(
      new Error('You cannot forward messages to this account'),
    );

    renderThread();
    fireEvent.click(screen.getByRole('button', { name: 'Message actions for: hello there' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Forward' }));
    const dialog = screen.getByRole('dialog', { name: 'Forward to' });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Sable' }));

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Forward' }));
    });

    expect(screen.getByRole('dialog', { name: 'Forward to' })).toBeTruthy();
    expect(within(dialog).getByRole('alert').textContent).toBe(
      'You cannot forward messages to this account',
    );
    expect(
      (within(dialog).getByRole('checkbox', { name: 'Sable' }) as HTMLInputElement).checked,
    ).toBe(true);
  });
});
