// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const chatState = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock('../lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock('../store/auth', () => ({
  useAuthStore: (selector: (state: { user: { id: string } }) => unknown) =>
    selector({ user: { id: 'me' } }),
}));
vi.mock('../store/chat', () => ({
  useChatStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector(chatState.current),
}));
vi.mock('../components/chat/ConversationList', () => ({ ConversationList: () => null }));
vi.mock('../components/chat/MessageList', () => ({ MessageList: () => null }));
vi.mock('../components/chat/Composer', () => ({ Composer: () => null }));
vi.mock('../components/chat/PeerPanel', () => ({
  PeerPanel: (props: { onClose?: () => void }) =>
    props.onClose
      ? React.createElement('button', { type: 'button', onClick: props.onClose }, 'Close details')
      : null,
}));
vi.mock('../components/chat/NewConversationModal', () => ({ NewConversationModal: () => null }));
vi.mock('../components/chat/SearchPanel', () => ({ SearchPanel: () => null }));

import { ChatsScreen } from './ChatsScreen';
import { isChatHistoryEntry, CHAT_HISTORY_KEY } from '../lib/chatStack';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const conversation = {
  id: 'conv-1',
  type: 'DIRECT',
  title: null,
  avatarUrl: null,
  peer: {
    id: 'peer',
    username: 'rune',
    displayName: 'Rune Kael',
    avatarUrl: null,
    presence: 'ONLINE',
    lastSeenAt: null,
  },
  participants: [],
};

function baseState(overrides: Record<string, unknown> = {}) {
  return {
    activeId: null,
    conversations: [conversation],
    archivedConversations: [],
    presence: {},
    online: true,
    closeActive: vi.fn(),
    select: vi.fn(),
    ...overrides,
  };
}

async function renderWithActive(activeId: string | null, closeActive = vi.fn()) {
  chatState.current = baseState({ activeId, closeActive });
  const view = render(React.createElement(ChatsScreen));
  await act(async () => {});
  return { closeActive, view };
}

describe('phone chat back stack', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    // jsdom does not evaluate media queries: a phone is the default here.
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  afterEach(() => {
    cleanup();
    window.history.replaceState(null, '', '/');
  });

  it('pushes one entry when a chat opens and closes the chat on browser Back', async () => {
    const { closeActive, view } = await renderWithActive('conv-1');
    expect(isChatHistoryEntry(window.history.state)).toBe(true);
    expect((window.history.state as Record<string, string>)[CHAT_HISTORY_KEY]).toBe('chat');
    expect((window.history.state as Record<string, string>).conversationId).toBe('conv-1');

    // Browser Back lands on the previous entry (no chat marker) and fires popstate.
    window.history.replaceState(null, '', '/');
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(closeActive).toHaveBeenCalledTimes(1);

    // A second Back has nothing of ours left to close.
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(closeActive).toHaveBeenCalledTimes(1);

    // The list is back, then opening the chat again pushes a fresh entry.
    chatState.current = baseState({ activeId: null, closeActive });
    view.rerender(React.createElement(ChatsScreen));
    await act(async () => {});
    chatState.current = baseState({ activeId: 'conv-1', closeActive });
    view.rerender(React.createElement(ChatsScreen));
    await act(async () => {});
    expect(isChatHistoryEntry(window.history.state)).toBe(true);
  });

  it('shows Reconnecting in the chat header while the socket retries', async () => {
    chatState.current = baseState({ activeId: 'conv-1', online: false, reconnecting: true });
    render(React.createElement(ChatsScreen));
    expect(screen.getByText('Reconnecting…')).toBeTruthy();
    expect(screen.queryByText('You are offline')).toBeNull();
  });

  it('the header back button steps back in history and closes the chat', async () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const { closeActive } = await renderWithActive('conv-1');

    fireEvent.click(screen.getByRole('button', { name: 'Back to conversations' }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(closeActive).toHaveBeenCalledTimes(1);

    // The popstate that follows must not close it twice.
    window.history.replaceState(null, '', '/');
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(closeActive).toHaveBeenCalledTimes(1);
    back.mockRestore();
  });

  it('keeps the phone header to back, details and calls, and opens details as a sheet', async () => {
    await renderWithActive('conv-1');
    // Search and New chat live on the list header, so the title has room.
    expect(screen.queryByRole('button', { name: 'Search messages' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New conversation' })).toBeNull();

    const back = screen.getByRole('button', { name: 'Back to conversations' });
    expect(back.className).toContain('h-11');
    expect(back.className).toContain('w-11');
    expect(back.textContent?.trim()).toBe('');

    const info = screen.getByRole('button', { name: 'Chat details' });
    expect(info.className).toContain('h-11');
    expect(info.className).toContain('w-11');
    expect(screen.queryByRole('dialog', { name: 'Chat details' })).toBeNull();

    fireEvent.click(info);
    expect(screen.getByRole('dialog', { name: 'Chat details' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close details' }));
    expect(screen.queryByRole('dialog', { name: 'Chat details' })).toBeNull();
  });

  it('keeps the details entry below 2xl and centres the header column', async () => {
    await renderWithActive('conv-1');
    const info = screen.getByRole('button', { name: 'Chat details' });
    expect(info.className).toContain('2xl:hidden');
    const header = screen.getByRole('heading', { level: 1 }).closest('header');
    expect(header?.firstElementChild?.className).toContain('max-w-[840px]');
    expect(header?.firstElementChild?.className).toContain('mx-auto');
  });

  it('reopens the chat on Forward and does not push on the wide layout', async () => {
    const onOpen = vi.fn();
    const { closeActive, view } = await renderWithActive(null);
    chatState.current = baseState({ activeId: 'conv-1', closeActive, select: onOpen });
    view.rerender(React.createElement(ChatsScreen));
    await act(async () => {});
    expect(isChatHistoryEntry(window.history.state)).toBe(true);

    window.history.replaceState(null, '', '/');
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(closeActive).toHaveBeenCalledTimes(1);
    // The close settles in the store, so the list is on screen with no chat.
    chatState.current = baseState({ activeId: null, closeActive, select: onOpen });
    view.rerender(React.createElement(ChatsScreen));
    await act(async () => {});

    // Forward: the browser lands on our entry again.
    window.history.replaceState(
      { [CHAT_HISTORY_KEY]: 'chat', conversationId: 'conv-1' },
      '',
      '/',
    );
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(onOpen).toHaveBeenCalledWith('conv-1');

    cleanup();
    window.history.replaceState(null, '', '/');
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: true,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    await renderWithActive('conv-1');
    expect(isChatHistoryEntry(window.history.state)).toBe(false);
  });
});
