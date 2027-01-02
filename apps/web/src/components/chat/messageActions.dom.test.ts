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
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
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

const theirMessage = message('m1', '1', { sender: peer, body: 'the first line' });
const myMessage = message('m2', '2', { body: 'my reply' });

function renderThread(messages: MessageDTO[] = [theirMessage, myMessage]) {
  useChatStore.setState({ messages: { c1: messages } });
  return render(React.createElement(MessageList, { conversation }));
}

function openActions(preview: string) {
  fireEvent.click(screen.getByRole('button', { name: `Message actions for: ${preview}` }));
}

function menuLabels(): string[] {
  const menu = screen.getByRole('menu', { name: 'Message actions' });
  return within(menu)
    .getAllByRole('menuitem')
    .map((item) => item.textContent ?? '');
}

describe('message actions menu and announcements', () => {
  beforeEach(() => {
    chatSocket.emit.mockReset();
    vi.mocked(api.get).mockReset().mockResolvedValue({ messages: [] });
    vi.mocked(api.post).mockReset();
    vi.mocked(api.delete).mockReset();
    (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = vi.fn();
    useToastStore.getState().clear();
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
      messages: { c1: [theirMessage, myMessage] },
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
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('opens one ordered menu from the actions button', () => {
    renderThread();
    expect(screen.getAllByRole('button', { name: /^Message actions for:/ })).toHaveLength(2);
    expect(screen.queryByRole('menu')).toBeNull();

    openActions('my reply');
    expect(menuLabels()).toEqual([
      'Reply',
      'React',
      'Copy',
      'Forward',
      'Pin',
      'Star',
      'Edit',
      'Delete for me',
      'Delete for everyone',
    ]);
    const items = screen.getAllByRole('menuitem');
    expect(items[items.length - 1]?.className).toContain('--ember');
    expect(items[items.length - 2]?.className).toContain('--ember');
    expect(items[0]?.className).not.toContain('--ember');
    expect(screen.getByRole('separator')).toBeTruthy();

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('offers only the actions that fit a message from someone else', () => {
    renderThread();
    openActions('the first line');
    expect(menuLabels()).toEqual([
      'Reply',
      'React',
      'Copy',
      'Forward',
      'Pin',
      'Star',
      'Delete for me',
    ]);
    const items = screen.getAllByRole('menuitem');
    expect(items[items.length - 1]?.className).toContain('--ember');
  });

  it('stars a message with an Undo toast and shows the star marker (WP-F F3)', async () => {
    vi.mocked(api.post).mockResolvedValue({ message: { ...myMessage, starred: true } });
    renderThread();

    openActions('my reply');
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Star' }));
    });
    expect(api.post).toHaveBeenCalledWith('/v1/messages/m2/star', { starred: true });
    expect(screen.getAllByRole('img', { name: 'Starred' })).toHaveLength(1);
    const toast = useToastStore
      .getState()
      .toasts.find((item) => item.message === 'Message starred.');
    expect(toast?.action?.label).toBe('Undo');

    // The menu now offers Unstar, and Undo sends the opposite star state.
    openActions('my reply');
    expect(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Unstar' })).toBeTruthy();
    vi.mocked(api.post).mockResolvedValue({ message: { ...myMessage, starred: false } });
    await act(async () => {
      toast!.action!.onClick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(api.post).toHaveBeenLastCalledWith('/v1/messages/m2/star', { starred: false });
    expect(screen.queryByRole('img', { name: 'Starred' })).toBeNull();
  });

  it('shows a star failure under the message', async () => {
    vi.mocked(api.post).mockRejectedValueOnce(new Error('This message cannot be starred'));
    renderThread();
    openActions('my reply');
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Star' }));
    });
    expect(screen.getByRole('alert').textContent).toBe('This message cannot be starred');
    expect(screen.queryByRole('menuitem', { name: 'Star' })).toBeNull();
  });

  it('opens on right-click and closes from the backdrop', () => {
    renderThread();
    fireEvent.contextMenu(screen.getByText('the first line'), { clientX: 40, clientY: 60 });
    expect(screen.getByRole('menu', { name: 'Message actions' })).toBeTruthy();
    expect(menuLabels()).toContain('Copy');

    fireEvent.click(screen.getByTestId('message-menu-backdrop'));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('opens on a touch long-press, and a drag cancels the press', () => {
    vi.useFakeTimers();
    renderThread();
    const row = screen.getByText('the first line');
    fireEvent.pointerDown(row, { pointerType: 'touch', pointerId: 1, clientX: 50, clientY: 80 });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByRole('menu', { name: 'Message actions' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.pointerDown(row, { pointerType: 'touch', pointerId: 2, clientX: 50, clientY: 80 });
    fireEvent.pointerMove(row, { pointerType: 'touch', pointerId: 2, clientX: 90, clientY: 90 });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(screen.queryByRole('menu')).toBeNull();

    // A mouse hold is not a long-press: desktop uses the button or right-click.
    fireEvent.pointerDown(row, { pointerType: 'mouse', pointerId: 3, clientX: 50, clientY: 80 });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('moves with arrow keys, Home and End, and returns focus on Escape', async () => {
    renderThread();
    const trigger = screen.getByRole('button', { name: 'Message actions for: my reply' });
    openActions('my reply');
    const menu = screen.getByRole('menu');
    expect(document.activeElement?.textContent).toBe('Reply');

    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('React');
    fireEvent.keyDown(menu, { key: 'End' });
    expect(document.activeElement?.textContent).toBe('Delete for everyone');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('Reply');
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(document.activeElement?.textContent).toBe('Delete for everyone');
    fireEvent.keyDown(menu, { key: 'Home' });
    expect(document.activeElement?.textContent).toBe('Reply');

    fireEvent.keyDown(menu, { key: 'Escape' });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('copies the message text, and says so when the browser refuses', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    renderThread();

    openActions('my reply');
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Copy' }));
    });
    expect(writeText).toHaveBeenCalledWith('my reply');
    expect(useToastStore.getState().toasts.some((toast) => toast.message === 'Message copied.')).toBe(
      true,
    );

    writeText.mockRejectedValueOnce(new Error('Permission denied'));
    openActions('my reply');
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Copy' }));
    });
    expect(
      useToastStore
        .getState()
        .toasts.some(
          (toast) => toast.message === 'Could not copy the message.' && toast.tone === 'error',
        ),
    ).toBe(true);
    // @ts-expect-error clearing the test-only clipboard stub
    delete navigator.clipboard;
  });

  it('deletes for me with an Undo toast that restores the message', async () => {
    vi.mocked(api.delete).mockResolvedValue({
      conversationId: 'c1',
      messageId: 'm1',
      scope: 'me',
      message: null,
    });
    vi.mocked(api.post).mockResolvedValue({ message: theirMessage });
    renderThread();

    openActions('the first line');
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete for me' }));
    });

    expect(api.delete).toHaveBeenCalledWith('/v1/messages/m1', { scope: 'me' });
    expect(screen.queryByText('the first line')).toBeNull();
    const toast = useToastStore
      .getState()
      .toasts.find((item) => item.message === 'Message deleted for you.');
    expect(toast?.action?.label).toBe('Undo');

    await act(async () => {
      toast!.action!.onClick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(api.post).toHaveBeenCalledWith('/v1/messages/m1/restore');
    expect(screen.getByText('the first line')).toBeTruthy();
    expect(useToastStore.getState().toasts.some((item) => item.message === 'Message restored.')).toBe(
      true,
    );

    // A refused restore keeps the message hidden and names the failure.
    useChatStore.setState({ messages: { c1: [theirMessage, myMessage] } });
    vi.mocked(api.post).mockRejectedValueOnce(new Error('Message not found'));
    openActions('the first line');
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete for me' }));
    });
    const second = useToastStore
      .getState()
      .toasts.find((item) => item.message === 'Message deleted for you.');
    await act(async () => {
      second!.action!.onClick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(
      useToastStore
        .getState()
        .toasts.some(
          (item) => item.message === 'Could not restore the message.' && item.tone === 'error',
        ),
    ).toBe(true);
    expect(screen.queryByText('the first line')).toBeNull();
  });

  it('floats the menu inside the window on a wide screen and keeps keyboard focus on it', async () => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    try {
      renderThread();
      const trigger = screen.getByRole('button', { name: 'Message actions for: my reply' });
      openActions('my reply');
      const menu = screen.getByRole('menu', { name: 'Message actions' });
      // The floating menu is visible before it takes focus; a hidden menu
      // would drop focus on <body> and ignore Escape and Tab.
      expect(menu.style.visibility).toBe('visible');
      const left = Number.parseInt(menu.style.left, 10);
      const top = Number.parseInt(menu.style.top, 10);
      expect(left).toBeGreaterThanOrEqual(8);
      expect(left).toBeLessThanOrEqual(1280 - 220 - 8);
      expect(top).toBeLessThanOrEqual(800 - 8);
      expect(document.activeElement?.textContent).toBe('Reply');

      // Tab closes the menu and puts focus back on the actions button.
      fireEvent.keyDown(menu, { key: 'Tab' });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      expect(screen.queryByRole('menu')).toBeNull();
      expect(document.activeElement).toBe(trigger);

      // Reopened: Escape does the same from any item.
      openActions('my reply');
      const again = screen.getByRole('menu', { name: 'Message actions' });
      fireEvent.keyDown(again, { key: 'ArrowDown' });
      expect(document.activeElement?.textContent).toBe('React');
      fireEvent.keyDown(again, { key: 'Escape' });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      expect(screen.queryByRole('menu')).toBeNull();
      expect(document.activeElement).toBe(trigger);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    }
  });

  it('keeps the actions button out of the flow and takes the band off the first day divider', () => {
    renderThread();
    const trigger = screen.getByRole('button', { name: 'Message actions for: my reply' });
    expect(trigger.parentElement?.className).toMatch(/\babsolute\b/);
    expect(trigger.parentElement?.parentElement?.className).toContain('relative');
    expect(trigger.className).toContain('group-hover/message:opacity-100');
    expect(trigger.className).toContain('focus-visible:opacity-100');

    const rows = document.querySelectorAll('[data-message-id]');
    const firstDivider = rows[0]?.firstElementChild as HTMLElement;
    expect(firstDivider.className).toContain('mt-0');
    expect(firstDivider.className).not.toContain('my-5');
  });

  it('keeps a confirm dialog for delete for everyone and names the consequence on the button', async () => {
    const tombstone = {
      ...myMessage,
      body: null,
      deletedForEveryone: true,
      attachments: [],
    };
    vi.mocked(api.delete).mockResolvedValue({
      conversationId: 'c1',
      messageId: 'm2',
      scope: 'everyone',
      message: tombstone,
    });
    renderThread();

    openActions('my reply');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete for everyone' }));
    expect(api.delete).not.toHaveBeenCalled();

    const dialog = screen.getByRole('dialog', { name: 'Delete this message for everyone?' });
    expect(dialog.textContent).toContain('cannot be undone');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete for everyone' }));
    });

    expect(api.delete).toHaveBeenCalledWith('/v1/messages/m2', { scope: 'everyone' });
    expect(screen.getByText('This message was deleted')).toBeTruthy();
    expect(
      useToastStore
        .getState()
        .toasts.some((item) => item.message === 'Message deleted for everyone.'),
    ).toBe(true);
  });

  it('shows a delivery word on every own message and announces a send failure with Retry', async () => {
    const pending = message('temp-1', '0', { clientId: 'client-temp', body: 'pending line' });
    const sent = message('m10', '10', { body: 'sent line' });
    const delivered = message('m11', '11', { body: 'delivered line', status: 'DELIVERED' });
    const read = message('m12', '12', { body: 'read line', status: 'READ' });
    const failed = message('temp-2', '0', { clientId: 'client-failed', body: 'failed line' });
    renderThread([pending, sent, delivered, read, failed]);
    useChatStore.setState({ sendErrors: { 'client-failed': 'Message not delivered' } });
    await act(async () => {});

    const statusOf = (id: string) => {
      const row = document.querySelector(`[data-message-id="${id}"]`) as HTMLElement;
      return within(row).getByTestId('delivery-status').textContent;
    };
    expect(statusOf('temp-1')).toBe('Sending');
    expect(statusOf('m10')).toBe('Sent');
    expect(statusOf('m11')).toBe('Delivered');
    expect(statusOf('m12')).toBe('Read');
    expect(statusOf('temp-2')).toBe('Not sent');

    const failedRow = document.querySelector('[data-message-id="temp-2"]') as HTMLElement;
    expect(within(failedRow).getByRole('alert').textContent).toBe('Message not delivered');
    const retry = vi.fn();
    await act(async () => {
      useChatStore.setState({ retry });
    });
    const refreshed = document.querySelector('[data-message-id="temp-2"]') as HTMLElement;
    fireEvent.click(within(refreshed).getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledWith('client-failed');
  });

  it('announces a new incoming message politely and ignores own sends', async () => {
    renderThread([theirMessage]);
    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe('');

    const incoming = message('m3', '3', { sender: peer, body: 'a second line' });
    await act(async () => {
      useChatStore.setState({ messages: { c1: [theirMessage, incoming] } });
    });
    expect(screen.getByRole('status').textContent).toBe('New message from Rune: a second line');

    const own = message('m4', '4', { sender: me, body: 'my own line' });
    await act(async () => {
      useChatStore.setState({ messages: { c1: [theirMessage, incoming, own] } });
    });
    expect(screen.getByRole('status').textContent).toBe('New message from Rune: a second line');

    const photo = message('m5', '5', {
      sender: peer,
      type: 'IMAGE',
      body: '',
      attachments: [
        {
          id: 'a1',
          kind: 'IMAGE',
          mimeType: 'image/png',
          sizeBytes: 100,
          width: 10,
          height: 10,
          durationMs: null,
          blurhash: null,
          waveform: null,
          url: 'https://example.test/photo.png',
          thumbnailUrl: 'https://example.test/thumb.png',
          viewOnce: false,
          openedAt: null,
        },
      ],
    });
    await act(async () => {
      useChatStore.setState({ messages: { c1: [theirMessage, incoming, own, photo] } });
    });
    expect(screen.getByRole('status').textContent).toBe('New photo from Rune.');
  });
});
