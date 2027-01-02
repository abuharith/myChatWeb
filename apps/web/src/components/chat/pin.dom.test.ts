// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ConversationDTO, MessageDTO } from '@voidlink/shared';

import { MessageList } from './MessageList';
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

const realFocusMessage = useChatStore.getState().focusMessage;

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

const myText = message('m1', '1', { body: 'hello there' });
const theirText = message('m2', '2', { sender: rune, body: 'from Rune' });
const systemLine = message('m3', '3', { type: 'SYSTEM', body: 'system note' });
const viewOnce = message('m4', '4', { body: 'burns after reading', viewOnce: true });
const encrypted = message('m5', '5', { body: 'ciphertext', encrypted: true });

const pinnedMine = { ...myText, pinned: true };
const pinnedTheirs = { ...theirText, pinned: true };

async function renderThread(messages: MessageDTO[] = [myText, theirText]) {
  useChatStore.setState({ messages: { c1: messages } });
  await act(async () => {
    render(React.createElement(MessageList, { conversation }));
  });
}

describe('message pin UI', () => {
  beforeEach(() => {
    chatSocket.emit.mockReset();
    vi.mocked(api.post).mockReset();
    vi.mocked(api.get).mockReset();
    vi.mocked(api.get).mockResolvedValue({ messages: [] });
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
      messages: { c1: [myText, theirText] },
      hasMore: { c1: false },
      hasMoreNewer: { c1: false },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      reactionErrors: {},
      editErrors: {},
      pinErrors: {},
      pinnedErrors: {},
      pinned: {},
      newerErrors: {},
      focus: null,
      replyTarget: null,
      editTarget: null,
      focusMessage: realFocusMessage,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('shows Pin only on pinnable messages and turns it into Unpin after a pin', async () => {
    vi.mocked(api.post).mockResolvedValue({ message: pinnedMine });
    await renderThread([myText, theirText, systemLine, viewOnce, encrypted]);

    const actionButtons = screen.getAllByRole('button', { name: /^Message actions for:/ });
    expect(actionButtons).toHaveLength(5);
    const pinnable: string[] = [];
    for (const button of actionButtons) {
      fireEvent.click(button);
      if (screen.queryByRole('menuitem', { name: 'Pin' })) {
        pinnable.push(button.getAttribute('aria-label') ?? '');
      }
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    }
    expect(pinnable).toEqual([
      'Message actions for: hello there',
      'Message actions for: from Rune',
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Message actions for: hello there' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Pin' }));
    });

    expect(api.post).toHaveBeenCalledWith('/v1/messages/m1/pin', { pinned: true });
    fireEvent.click(screen.getByRole('button', { name: 'Message actions for: hello there' }));
    expect(screen.getByRole('menuitem', { name: 'Unpin' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.getByLabelText('Pinned')).toBeTruthy();
    expect(screen.getByText('1 pinned')).toBeTruthy();
  });

  it('hides the tray when there are no pins and lists rows when pinned', async () => {
    await renderThread();
    expect(screen.queryByText(/pinned$/)).toBeNull();

    cleanup();
    vi.mocked(api.get).mockResolvedValue({ messages: [pinnedTheirs, pinnedMine] });
    await renderThread();
    useChatStore.setState({ pinned: { c1: [pinnedTheirs, pinnedMine] } });
    await act(async () => {});

    expect(screen.getByText('2 pinned')).toBeTruthy();
    expect(screen.getByText('Rune: from Rune')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /2 pinned/ }));

    const list = screen.getByRole('list', { name: 'Pinned messages' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getAllByRole('button', { name: 'Unpin' })).toHaveLength(2);
  });

  it('jumps to a pinned message from the tray and closes the panel', async () => {
    const focus = vi.fn().mockResolvedValue(undefined);
    vi.mocked(api.get).mockResolvedValue({ messages: [pinnedTheirs] });
    await renderThread();
    useChatStore.setState({ pinned: { c1: [pinnedTheirs] }, focusMessage: focus });
    await act(async () => {});

    fireEvent.click(screen.getByRole('button', { name: /1 pinned/ }));
    const list = screen.getByRole('list', { name: 'Pinned messages' });
    fireEvent.click(within(list).getByRole('button', { name: 'Jump' }));

    expect(focus).toHaveBeenCalledWith('c1', 'm2', '2');
    expect(screen.queryByRole('list', { name: 'Pinned messages' })).toBeNull();
  });

  it('unpins from the tray and removes the row', async () => {
    vi.mocked(api.get).mockResolvedValue({ messages: [pinnedTheirs] });
    vi.mocked(api.post).mockResolvedValue({ message: theirText });
    await renderThread([myText, theirText]);
    useChatStore.setState({ pinned: { c1: [pinnedTheirs] } });
    await act(async () => {});

    fireEvent.click(screen.getByRole('button', { name: /1 pinned/ }));
    const list = screen.getByRole('list', { name: 'Pinned messages' });

    await act(async () => {
      fireEvent.click(within(list).getByRole('button', { name: 'Unpin' }));
    });

    expect(api.post).toHaveBeenCalledWith('/v1/messages/m2/pin', { pinned: false });
    expect(screen.queryByText('1 pinned')).toBeNull();
    expect(useChatStore.getState().pinned.c1).toEqual([]);
  });

  it('keeps Pin and shows the error under the bubble when the server refuses', async () => {
    vi.mocked(api.post).mockRejectedValue(
      new Error('Unpin a message first: this chat has 50 pins'),
    );
    await renderThread();

    fireEvent.click(screen.getByRole('button', { name: 'Message actions for: hello there' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Pin' }));
    });

    expect(screen.getByRole('alert').textContent).toBe(
      'Unpin a message first: this chat has 50 pins',
    );
    expect(useChatStore.getState().messages.c1![0]!.pinned).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Message actions for: hello there' }));
    expect(screen.getByRole('menuitem', { name: 'Pin' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Unpin' })).toBeNull();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  });

  it('updates the tray when a pin arrives through message:update', async () => {
    await renderThread();
    expect(screen.queryByText('1 pinned')).toBeNull();

    await act(async () => {
      useChatStore.getState().applyMessageUpdate({ ...theirText, pinned: true });
    });

    expect(screen.getByText('1 pinned')).toBeTruthy();
    expect(screen.getByLabelText('Pinned')).toBeTruthy();
  });
});
