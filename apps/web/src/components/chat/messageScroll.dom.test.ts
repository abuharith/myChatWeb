// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { ConversationDTO, MessageDTO } from '@voidlink/shared';

import { MessageList } from './MessageList';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const loadNewer = vi.hoisted(() => vi.fn());

function message(id: string, seq: string): MessageDTO {
  return {
    id,
    clientId: `client-${id}`,
    conversationId: 'c1',
    seq,
    type: 'TEXT',
    body: `body ${id}`,
    encrypted: false,
    sender: null,
    replyToId: null,
    createdAt: '2026-12-04T10:00:00.000Z',
    editedAt: null,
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
  participants: [],
  peer: null,
  lastMessage: null,
} as ConversationDTO;

/** jsdom has no layout, so the scroll metrics have to be supplied. */
function sizeScroller(
  element: HTMLElement,
  metrics: { scrollHeight: number; clientHeight: number; scrollTop: number },
) {
  for (const [key, value] of Object.entries(metrics)) {
    Object.defineProperty(element, key, { configurable: true, value });
  }
}

function renderList(hasMoreNewer = true, loadingMessages = false) {
  useChatStore.setState({
    messages: { c1: [message('m1', '42')] },
    hasMore: { c1: false },
    hasMoreNewer: { c1: hasMoreNewer },
    loaded: { c1: true },
    typing: {},
    sendErrors: {},
    loadingMessages,
    focus: null,
  });

  const { container } = render(React.createElement(MessageList, { conversation }));
  const scroller = container.querySelector('[aria-live="polite"]') as HTMLElement;
  if (!scroller) throw new Error('message scroller missing');
  return scroller;
}

describe('message list forward loading on scroll', () => {
  beforeEach(() => {
    (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = vi.fn();
    useAuthStore.setState({
      user: {
        id: 'me',
        username: 'me',
        displayName: 'Me',
        email: 'me@voidlink.test',
        avatarUrl: null,
      },
    });
    loadNewer.mockReset();
    useChatStore.setState({ loadNewer });
  });

  afterEach(() => {
    cleanup();
  });

  it('loads the next page when the thread is scrolled near its end', () => {
    const scroller = renderList();
    sizeScroller(scroller, { scrollHeight: 1200, clientHeight: 500, scrollTop: 620 });

    fireEvent.scroll(scroller);

    expect(loadNewer).toHaveBeenCalledWith('c1');
  });

  it('does nothing while there is no newer page or the reader is mid-thread', () => {
    const scroller = renderList();
    sizeScroller(scroller, { scrollHeight: 1200, clientHeight: 500, scrollTop: 100 });
    fireEvent.scroll(scroller);
    expect(loadNewer).not.toHaveBeenCalled();

    cleanup();
    const exhausted = renderList(false);
    sizeScroller(exhausted, { scrollHeight: 1200, clientHeight: 500, scrollTop: 700 });
    fireEvent.scroll(exhausted);
    expect(loadNewer).not.toHaveBeenCalled();
  });

  it('does not stack requests while a page is already loading', () => {
    const scroller = renderList(true, true);
    sizeScroller(scroller, { scrollHeight: 1200, clientHeight: 500, scrollTop: 700 });

    fireEvent.scroll(scroller);

    expect(loadNewer).not.toHaveBeenCalled();
  });
});
