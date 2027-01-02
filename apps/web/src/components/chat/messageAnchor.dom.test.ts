// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import type { ConversationDTO, MessageDTO } from '@voidlink/shared';

vi.mock('../../lib/api', () => ({
  ApiError: class ApiError extends Error {},
  api: {
    get: vi.fn().mockResolvedValue({ pins: [] }),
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

const observers: { callback: ResizeObserverCallback }[] = [];
class FakeResizeObserver {
  callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    observers.push({ callback });
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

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
  };
}

const conversation = {
  id: 'c1',
  type: 'DIRECT',
  title: null,
  description: null,
  avatarUrl: null,
  myRole: 'OWNER' as const,
  mutedUntil: null,
pinned: false,
  archived: false,
  saved: false,
  lastMessageAt: null,
  unreadCount: 0,
  participants: [],
  peer: null,
  lastMessage: null,
} as ConversationDTO;

function size(element: HTMLElement, metrics: Record<string, number>) {
  for (const [key, value] of Object.entries(metrics)) {
    Object.defineProperty(element, key, { configurable: true, writable: true, value });
  }
}

describe('thread stays anchored while media loads (D7)', () => {
  const original = globalThis.ResizeObserver;

  beforeEach(() => {
    observers.length = 0;
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = FakeResizeObserver;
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
      messages: { c1: [message('m1', '1'), message('m2', '2')] },
      hasMore: { c1: false },
      hasMoreNewer: { c1: false },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      newerErrors: {},
      pinned: { c1: [] },
      pinnedErrors: {},
      loadingMessages: false,
      focus: null,
    });
  });

  afterEach(() => {
    cleanup();
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = original;
  });

  it('follows content that grows while pinned, and leaves a scrolled-up reader alone', () => {
    const { container } = render(React.createElement(MessageList, { conversation }));
    const scroller = container.querySelector('[data-testid="message-scroller"]') as HTMLElement;
    expect(observers.length).toBeGreaterThan(0);
    const observer = observers[observers.length - 1]!;

    // Pinned to the newest row, then a photo decodes and the content grows.
    size(scroller, { scrollHeight: 900, clientHeight: 400, scrollTop: 500 });
    size(scroller, { scrollHeight: 1140, clientHeight: 400, scrollTop: 500 });
    act(() => {
      observer.callback([] as never, observer as never);
    });
    expect(scroller.scrollTop).toBe(1140);

    // The reader scrolls up; later growth must not pull them back down.
    size(scroller, { scrollTop: 100 });
    act(() => {
      scroller.dispatchEvent(new Event('scroll'));
    });
    size(scroller, { scrollHeight: 1300, clientHeight: 400, scrollTop: 100 });
    act(() => {
      observer.callback([] as never, observer as never);
    });
    expect(scroller.scrollTop).toBe(100);
  });
});
