// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ConversationDTO, LinkPreviewDTO, MessageDTO } from '@voidlink/shared';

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

const preview: LinkPreviewDTO = {
  id: 'p1',
  url: 'https://news.example/story',
  title: 'Story title',
  description: 'Story summary',
  siteName: 'News Site',
  imageUrl: '/v1/link-previews/p1/image?token=t',
};

function message(id: string, seq: string, overrides: Partial<MessageDTO> = {}): MessageDTO {
  return {
    id,
    clientId: `client-${id}`,
    conversationId: 'c1',
    seq,
    type: 'TEXT',
    body: 'See https://news.example/story, written by @rune.',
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

function renderThread(messages: MessageDTO[]) {
  useChatStore.setState({ messages: { c1: messages } });
  return render(React.createElement(MessageList, { conversation }));
}

describe('link previews in messages (WP-F F4)', () => {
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
      messages: { c1: [] },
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
      error: null,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('turns plain http links into safe external anchors and keeps mentions', () => {
    renderThread([message('m1', '1', { sender: peer })]);
    const link = screen.getByRole('link', { name: 'https://news.example/story' });
    expect(link.getAttribute('href')).toBe('https://news.example/story');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(screen.getByText('@rune')).toBeTruthy();
  });

  it('never links other schemes or links with a password', () => {
    renderThread([
      message('m1', '1', {
        sender: peer,
        body: 'javascript:alert(1) https://user:pass@news.example/x',
      }),
    ]);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows a card with the copied image, site name, title and description', () => {
    renderThread([
      message('m1', '1', {
        sender: peer,
        linkPreviews: [
          preview,
          {
            id: 'p2',
            url: 'https://other.example/page',
            title: 'Other page',
            description: null,
            siteName: 'Other site',
            imageUrl: null,
          },
        ],
      }),
    ]);
    const cards = screen.getByTestId('link-previews');
    expect(within(cards).getByText('News Site')).toBeTruthy();
    expect(within(cards).getByText('Story title')).toBeTruthy();
    expect(within(cards).getByText('Story summary')).toBeTruthy();
    const image = within(cards).getByRole('presentation', { hidden: true }) as HTMLImageElement;
    expect(image.getAttribute('src')).toBe('/v1/link-previews/p1/image?token=t');
    expect(image.getAttribute('alt')).toBe('');

    const cardLinks = within(cards).getAllByRole('link');
    expect(cardLinks).toHaveLength(2);
    expect(cardLinks[0]?.getAttribute('href')).toBe('https://news.example/story');
    expect(cardLinks[0]?.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(cardLinks[1]?.getAttribute('href')).toBe('https://other.example/page');
    expect(within(cards).getByText('Other page')).toBeTruthy();
    expect(within(cards).getByText('Other site')).toBeTruthy();
  });

  it('shows no card on a tombstone or a blocked sender message', () => {
    renderThread([
      message('m1', '1', {
        sender: peer,
        deletedForEveryone: true,
        body: null,
        linkPreviews: [preview],
      }),
      message('m2', '2', {
        sender: peer,
        senderBlocked: true,
        linkPreviews: [preview],
      }),
    ]);
    expect(screen.queryByTestId('link-previews')).toBeNull();
  });

  it('lets only the sender remove the preview, and the link stays clickable', async () => {
    const theirs = message('m1', '1', { sender: peer, linkPreviews: [preview] });
    const mine = message('m2', '2', { body: 'My link https://news.example/story', linkPreviews: [preview] });
    renderThread([theirs, mine]);

    // A recipient's menu has no remove action.
    fireEvent.click(screen.getByRole('button', { name: /Message actions for: See https/ }));
    expect(
      within(screen.getByRole('menu')).queryByRole('menuitem', { name: 'Remove link preview' }),
    ).toBeNull();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });

    vi.mocked(api.delete).mockResolvedValue({
      message: { ...mine, linkPreviews: [] },
    });
    fireEvent.click(screen.getByRole('button', { name: /Message actions for: My link/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Remove link preview' }));
    });
    expect(api.delete).toHaveBeenCalledWith('/v1/messages/m2/link-preview');

    // Only the recipient's card is left; the sender's link still opens the page.
    expect(screen.getAllByTestId('link-previews')).toHaveLength(1);
    const myRow = document.querySelector('[data-message-id="m2"]') as HTMLElement;
    expect(within(myRow).getByRole('link', { name: 'https://news.example/story' })).toBeTruthy();
    expect(within(myRow).queryByTestId('link-previews')).toBeNull();
  });

  it('keeps the card and shows an error toast when removal fails', async () => {
    const mine = message('m2', '2', { body: 'My link https://news.example/story', linkPreviews: [preview] });
    renderThread([mine]);
    vi.mocked(api.delete).mockRejectedValueOnce(new Error('Only the sender can remove a link preview'));
    fireEvent.click(screen.getByRole('button', { name: /Message actions for: My link/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Remove link preview' }));
    });
    expect(screen.getByTestId('link-previews')).toBeTruthy();
    const toast = useToastStore
      .getState()
      .toasts.find((item) => item.message === 'Could not remove the link preview.');
    expect(toast?.tone).toBe('error');
  });
});
