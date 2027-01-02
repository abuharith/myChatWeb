// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ConversationDTO, MessageDTO } from '@voidlink/shared';

import { MAX_TOP_SPACER, MessageList } from './MessageList';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const loadNewer = vi.hoisted(() => vi.fn());

function message(id: string, seq: string, senderId?: string): MessageDTO {
  return {
    id,
    clientId: `client-${id}`,
    conversationId: 'c1',
    seq,
    type: 'TEXT',
    body: `body ${id}`,
    encrypted: false,
    sender: senderId
      ? {
          id: senderId,
          username: senderId,
          displayName: senderId,
          avatarUrl: null,
          presence: 'ONLINE',
          lastSeenAt: null,
        }
      : null,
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

/** jsdom has no layout, so the scroll metrics have to be supplied. */
function sizeScroller(
  element: HTMLElement,
  metrics: { scrollHeight: number; clientHeight: number; scrollTop: number },
) {
  for (const [key, value] of Object.entries(metrics)) {
    Object.defineProperty(element, key, { configurable: true, writable: true, value });
  }
}

/**
 * jsdom has no layout, so a scrollable thread has to be modelled: rows sit
 * `rowHeight` apart and move with the viewport, while the scroller reports the
 * sizes its own effects read. Call the returned `patchRows` again after the row
 * set changes.
 */
function mockScrollLayout(
  scroller: HTMLElement,
  layout: { ids: string[]; scrollTop: number; clientHeight: number },
  rowHeight = 100,
) {
  Object.defineProperty(scroller, 'scrollTop', {
    configurable: true,
    get: () => layout.scrollTop,
    set: (value: number) => {
      layout.scrollTop = value;
    },
  });
  Object.defineProperty(scroller, 'scrollHeight', {
    configurable: true,
    get: () => layout.ids.length * rowHeight,
  });
  Object.defineProperty(scroller, 'clientHeight', {
    configurable: true,
    get: () => layout.clientHeight,
  });
  Object.defineProperty(scroller, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      top: 0,
      bottom: layout.clientHeight,
      height: layout.clientHeight,
      left: 0,
      right: 0,
      width: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
  });

  const patchRows = () => {
    for (const row of scroller.querySelectorAll<HTMLElement>('[data-message-id]')) {
      const id = row.dataset.messageId!;
      Object.defineProperty(row, 'getBoundingClientRect', {
        configurable: true,
        value: () => {
          const top = layout.ids.indexOf(id) * rowHeight - layout.scrollTop;
          return {
            top,
            bottom: top + rowHeight,
            height: rowHeight,
            left: 0,
            right: 0,
            width: 0,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          };
        },
      });
    }
  };
  patchRows();
  return patchRows;
}

function renderList(hasMoreNewer = true, loadingMessages = false) {
  useChatStore.setState({
    messages: { c1: [message('m1', '42')] },
    hasMore: { c1: false },
    hasMoreNewer: { c1: hasMoreNewer },
    loaded: { c1: true },
    typing: {},
    sendErrors: {},
    newerErrors: {},
    loadingMessages,
    focus: null,
  });

  const { container } = render(React.createElement(MessageList, { conversation }));
  const scroller = container.querySelector(
    '[data-testid="message-scroller"]',
  ) as HTMLElement;
  if (!scroller) throw new Error('message scroller missing');
  return scroller;
}

// The storage-backed actions are replaced in some tests; keep the real ones so
// every test in this file starts from the store's own behaviour.
const realSavePosition = useChatStore.getState().savePosition;
const realClearPosition = useChatStore.getState().clearPosition;

describe('message list forward loading on scroll', () => {
  beforeEach(() => {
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
    loadNewer.mockReset();
    useChatStore.setState({ loadNewer });
  });

  afterEach(() => {
    cleanup();
    useChatStore.setState({
      savePosition: realSavePosition,
      clearPosition: realClearPosition,
    });
  });

  it('loads the next page when the thread is scrolled near its end', () => {
    const scroller = renderList();
    sizeScroller(scroller, { scrollHeight: 1200, clientHeight: 500, scrollTop: 620 });

    fireEvent.scroll(scroller);

    expect(loadNewer).toHaveBeenCalledWith('c1');
  });

  it('opens a thread at its newest row', () => {
    useChatStore.setState({
      messages: {},
      hasMoreNewer: { c1: false },
      newerErrors: {},
      loadingMessages: false,
      focus: null,
    });
    const { container } = render(React.createElement(MessageList, { conversation }));
    const scroller = container.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    sizeScroller(scroller, { scrollHeight: 1200, clientHeight: 500, scrollTop: 0 });

    act(() => {
      useChatStore.setState({ messages: { c1: [message('m1', '1'), message('m2', '2')] } });
    });

    expect(scroller.scrollTop).toBe(1200);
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

  it('offers an inline retry when a forward page failed', () => {
    const scroller = renderList();
    sizeScroller(scroller, { scrollHeight: 1200, clientHeight: 500, scrollTop: 100 });

    act(() => {
      useChatStore.setState({ newerErrors: { c1: 'Could not load newer messages' } });
    });

    expect(screen.getByRole('alert').textContent).toBe('Could not load newer messages');

    fireEvent.scroll(scroller);
    expect(loadNewer).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(loadNewer).toHaveBeenCalledWith('c1');
  });

  it('keeps the reading position when rows are added above the viewport', () => {
    useChatStore.setState({
      messages: { c1: [message('m1', '1'), message('m2', '2'), message('m3', '3')] },
      hasMoreNewer: { c1: false },
      newerErrors: {},
      loadingMessages: false,
      focus: null,
    });
    const { container } = render(React.createElement(MessageList, { conversation }));
    const scroller = container.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    sizeScroller(scroller, { scrollHeight: 900, clientHeight: 400, scrollTop: 300 });

    // Let the list record the starting height before it changes.
    act(() => {
      useChatStore.setState((state) => ({ messages: { c1: [...state.messages.c1!] } }));
    });

    sizeScroller(scroller, { scrollHeight: 1000, clientHeight: 400, scrollTop: 300 });
    act(() => {
      useChatStore.setState((state) => ({
        messages: { c1: [message('m0', '0'), ...state.messages.c1!] },
      }));
    });

    expect(scroller.scrollTop).toBe(400);
  });

  it('stays at the newest row after a forward page', () => {
    useChatStore.setState({
      messages: { c1: [message('m1', '1'), message('m2', '2')] },
      hasMoreNewer: { c1: true },
      newerErrors: {},
      loadingMessages: false,
      focus: null,
    });
    const { container } = render(React.createElement(MessageList, { conversation }));
    const scroller = container.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    sizeScroller(scroller, { scrollHeight: 900, clientHeight: 400, scrollTop: 500 });

    act(() => {
      useChatStore.setState((state) => ({ messages: { c1: [...state.messages.c1!] } }));
    });

    sizeScroller(scroller, { scrollHeight: 1000, clientHeight: 400, scrollTop: 500 });
    act(() => {
      useChatStore.setState((state) => ({
        messages: { c1: [...state.messages.c1!, message('m3', '3')] },
      }));
    });

    expect(scroller.scrollTop).toBe(1000);
  });

  it('does not snap to the bottom when the window is replaced by a jump page', () => {
    useChatStore.setState({
      messages: { c1: [message('m5', '5'), message('m6', '6')] },
      hasMoreNewer: { c1: true },
      newerErrors: {},
      loadingMessages: false,
      focus: null,
    });
    const { container } = render(React.createElement(MessageList, { conversation }));
    const scroller = container.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    sizeScroller(scroller, { scrollHeight: 900, clientHeight: 400, scrollTop: 500 });

    // Let the list record the starting height before the replacement.
    act(() => {
      useChatStore.setState((state) => ({ messages: { c1: [...state.messages.c1!] } }));
    });
    act(() => {
      useChatStore.setState({ messages: { c1: [message('m1', '1'), message('m2', '2')] } });
    });

    // The old last row is gone, so this is a replacement, not an append.
    expect(scroller.scrollTop).toBe(500);
  });

  it('does not stack requests while a page is already loading', () => {
    const scroller = renderList(true, true);
    sizeScroller(scroller, { scrollHeight: 1200, clientHeight: 500, scrollTop: 700 });

    fireEvent.scroll(scroller);

    expect(loadNewer).not.toHaveBeenCalled();
  });

  it('keeps the reader’s place when a live message trims the row above it', () => {
    // A full window drops its oldest row so the newest one fits. The rows on
    // screen move up by that row's height, so the offset has to move with them,
    // measured from a row that is still there rather than a height guess.
    const rowHeight = 100;
    const clientHeight = 300;
    const layout = {
      ids: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'],
      // Far enough from the bottom that a live message must not follow it.
      scrollTop: 100,
      clientHeight,
    };

    useChatStore.setState({
      messages: { c1: layout.ids.map((id, index) => message(id, String(index + 1))) },
      hasMore: { c1: false },
      hasMoreNewer: { c1: false },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      newerErrors: {},
      loadingMessages: false,
      focus: null,
    });

    const { container } = render(React.createElement(MessageList, { conversation }));
    const scroller = container.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    if (!scroller) throw new Error('message scroller missing');

    const patchRows = mockScrollLayout(scroller, layout, rowHeight);

    // m2 sits at the top of the viewport; the reader is anchored to it. (The
    // opening pass pinned the thread to its bottom, so scroll up first.)
    layout.scrollTop = 100;
    fireEvent.scroll(scroller);
    expect(layout.scrollTop).toBe(100);

    // One live message arrives in a full window: m1 leaves the top and m7 is
    // appended. The list must move the offset up by that row's height.
    layout.ids = ['m2', 'm3', 'm4', 'm5', 'm6', 'm7'];
    act(() => {
      useChatStore.setState({
        messages: { c1: layout.ids.map((id, index) => message(id, String(index + 2))) },
      });
    });
    patchRows();

    expect(layout.scrollTop).toBe(0);
    const m2 = scroller.querySelector<HTMLElement>('[data-message-id="m2"]')!;
    expect(m2.getBoundingClientRect().top).toBe(0);

    // A second trim takes the anchored row itself. There is no slack above, so
    // the browser clamps at 0; what matters is that the list never scrolls
    // the other way and buries the rows the reader was reading.
    layout.scrollTop = 0;
    fireEvent.scroll(scroller);
    layout.ids = ['m3', 'm4', 'm5', 'm6', 'm7', 'm8'];
    act(() => {
      useChatStore.setState({
        messages: { c1: layout.ids.map((id, index) => message(id, String(index + 3))) },
      });
    });
    patchRows();
    expect(layout.scrollTop).toBeLessThanOrEqual(0);

    // The spacer is only a stand-in for history that was cut away. Loading an
    // older page back in must replace it, or a blank band stays above the rows
    // for the rest of the session.
    expect(scroller.querySelector('[data-testid="top-spacer"]')).not.toBeNull();
    layout.ids = ['m2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8'];
    act(() => {
      useChatStore.setState({
        messages: { c1: layout.ids.map((id, index) => message(id, String(index + 2))) },
      });
    });
    patchRows();
    expect(scroller.querySelector('[data-testid="top-spacer"]')).toBeNull();
  });

  it('caps the blank band left by trims while the reader sits at the top', () => {
    const rowHeight = 100;
    const clientHeight = 300;
    const layout = {
      ids: ['m0', 'm1', 'm2', 'm3', 'm4', 'm5'],
      scrollTop: 0,
      clientHeight,
    };

    useChatStore.setState({
      messages: { c1: layout.ids.map((id, index) => message(id, String(index + 1))) },
      hasMore: { c1: true },
      hasMoreNewer: { c1: false },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      newerErrors: {},
      loadingMessages: false,
      focus: null,
    });

    const { container } = render(React.createElement(MessageList, { conversation }));
    const scroller = container.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    if (!scroller) throw new Error('message scroller missing');

    const patchRows = mockScrollLayout(scroller, layout, rowHeight);

    // A burst of live messages, each trimming the oldest row while the reader
    // stays parked at the top: every one would otherwise add blank height.
    for (let index = 0; index < 10; index += 1) {
      layout.scrollTop = 0;
      fireEvent.scroll(scroller);
      layout.ids = [...layout.ids.slice(1), `n${index}`];
      act(() => {
        useChatStore.setState({
          messages: {
            c1: layout.ids.map((id, offset) => message(id, String(offset + 1))),
          },
        });
      });
      patchRows();
    }

    const spacer = scroller.querySelector<HTMLElement>('[data-testid="top-spacer"]');
    expect(spacer).not.toBeNull();
    expect(Number.parseInt(spacer!.style.height, 10)).toBe(MAX_TOP_SPACER);
  });

  it('retires the jump pill in the commit that adds the top spacer', () => {
    // A trim at the very top has no scroll offset left to give back, so the pass
    // returns early to commit a spacer. The reader's place has already changed by
    // then, and a pill describing the pre-trim position must not survive into
    // that commit. The pass after it repairs atBottom either way, so the commits
    // are the only place the stale and fixed versions differ: Profiler reports
    // each commit's DOM, letting the test look at the spacer's own commit.
    const rowHeight = 100;
    const layout = {
      ids: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'],
      scrollTop: 0,
      clientHeight: 400,
    };

    useChatStore.setState({
      messages: { c1: layout.ids.map((id, index) => message(id, String(index + 1))) },
      hasMore: { c1: false },
      hasMoreNewer: { c1: true },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      newerErrors: {},
      loadingMessages: false,
      focus: null,
    });

    const commits: { spacer: boolean; pill: boolean }[] = [];
    let container: HTMLElement | null = null;
    const onRender = () => {
      if (!container) return;
      commits.push({
        spacer: container.querySelector('[data-testid="top-spacer"]') !== null,
        pill: [...container.querySelectorAll('button')].some((button) =>
          /jump to latest|new message/i.test(button.textContent ?? ''),
        ),
      });
    };

    const rendered = render(
      React.createElement(
        React.Profiler,
        { id: 'message-list', onRender },
        React.createElement(MessageList, { conversation }),
      ),
    );
    container = rendered.container;
    const scroller = rendered.container.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    if (!scroller) throw new Error('message scroller missing');
    const patchRows = mockScrollLayout(scroller, layout, rowHeight);

    // A short viewport leaves the reader away from the bottom, so the pill shows.
    fireEvent.scroll(scroller);
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeTruthy();

    // The viewport grows until the thread nearly fits; the trim at the top then
    // leaves the reader at the bottom, where no pill is due.
    commits.length = 0;
    layout.clientHeight = 500;
    layout.ids = ['m2', 'm3', 'm4', 'm5', 'm6', 'n0'];
    act(() => {
      useChatStore.setState({
        messages: {
          c1: layout.ids.map((id, index) => message(id, String(index + 2))),
        },
      });
    });
    patchRows();

    const spacerCommit = commits.find((commit) => commit.spacer);
    expect(spacerCommit).toBeTruthy();
    expect(spacerCommit!.pill).toBe(false);
    expect(
      screen.queryByRole('button', { name: /jump to latest|new message/i }),
    ).toBeNull();
  });

  it('does not pin to the bottom when a jump to latest fails', async () => {
    const scroller = renderList(true);
    sizeScroller(scroller, { scrollHeight: 1200, clientHeight: 500, scrollTop: 100 });
    fireEvent.scroll(scroller);

    const jumpToLatest = vi.fn().mockResolvedValue(false);
    act(() => {
      useChatStore.setState({ jumpToLatest });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Jump to latest' }));
    expect(jumpToLatest).toHaveBeenCalledWith('c1');
    // Let the rejected jump settle before the next message arrives.
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      useChatStore.setState({
        messages: { c1: [message('m1', '42'), message('m2', '43')] },
      });
    });

    expect(scroller.scrollTop).toBe(100);
  });

  it('offers a jump back to the newest row once the reader scrolls away', () => {
    const scroller = renderList(true);
    sizeScroller(scroller, { scrollHeight: 1200, clientHeight: 500, scrollTop: 680 });

    // Start pinned, so the list knows which row the reader has already seen.
    fireEvent.scroll(scroller);
    sizeScroller(scroller, { scrollHeight: 1200, clientHeight: 500, scrollTop: 100 });
    fireEvent.scroll(scroller);

    act(() => {
      useChatStore.setState({
        messages: { c1: [message('m1', '42'), message('m2', '43')] },
      });
    });

    expect(screen.getByRole('button', { name: '1 new message' })).toBeTruthy();
  });

  it('does not count the reader’s own send as a new message', () => {
    const rowHeight = 100;
    const layout = { ids: ['m1', 'm2', 'm3'], scrollTop: 0, clientHeight: 100 };

    useChatStore.setState({
      messages: { c1: layout.ids.map((id, index) => message(id, String(index + 1))) },
      hasMore: { c1: false },
      // No forward page, so only the count can raise the pill.
      hasMoreNewer: { c1: false },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      newerErrors: {},
      loadingMessages: false,
      focus: null,
    });

    const { container } = render(React.createElement(MessageList, { conversation }));
    const scroller = container.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    if (!scroller) throw new Error('message scroller missing');
    const patchRows = mockScrollLayout(scroller, layout, rowHeight);

    // Park the reader away from the newest row; the opening pass pinned it.
    layout.scrollTop = 0;
    fireEvent.scroll(scroller);

    // The optimistic row is skipped, but the server echoes it back with a real
    // sequence. That echo is the reader's own text, not news.
    layout.ids = ['m1', 'm2', 'm3', 'mine'];
    act(() => {
      useChatStore.setState({
        messages: {
          c1: [
            message('m1', '1'),
            message('m2', '2'),
            message('m3', '3'),
            message('mine', '4', 'me'),
          ],
        },
      });
    });
    patchRows();
    expect(
      screen.queryByRole('button', { name: /jump to latest|new message/i }),
    ).toBeNull();

    // A peer message after it is the first arrival that counts.
    layout.ids = ['m1', 'm2', 'm3', 'mine', 'theirs'];
    act(() => {
      useChatStore.setState({
        messages: {
          c1: [
            message('m1', '1'),
            message('m2', '2'),
            message('m3', '3'),
            message('mine', '4', 'me'),
            message('theirs', '5', 'peer'),
          ],
        },
      });
    });
    patchRows();

    expect(screen.getByRole('button', { name: '1 new message' })).toBeTruthy();
  });

  it('drops the saved reading position while the reader sits at the bottom', () => {
    const rowHeight = 100;
    const layout = { ids: ['m1', 'm2', 'm3'], scrollTop: 0, clientHeight: 100 };

    useChatStore.setState({
      messages: { c1: layout.ids.map((id, index) => message(id, String(index + 1))) },
      hasMore: { c1: false },
      hasMoreNewer: { c1: false },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      newerErrors: {},
      loadingMessages: false,
      focus: null,
    });

    const savePosition = vi.fn();
    const clearPosition = vi.fn();
    act(() => {
      useChatStore.setState({ savePosition, clearPosition });
    });

    const { container } = render(React.createElement(MessageList, { conversation }));
    const scroller = container.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    if (!scroller) throw new Error('message scroller missing');
    mockScrollLayout(scroller, layout, rowHeight);

    // Away from the newest row, the top visible row is remembered.
    layout.scrollTop = 0;
    fireEvent.scroll(scroller);
    expect(savePosition).toHaveBeenCalledWith('c1', 'm1', '1');

    // Back at the newest row there is nowhere to return to; a thread left here
    // must reopen at its newest row, not on a row that may have been trimmed.
    layout.scrollTop = layout.ids.length * rowHeight;
    fireEvent.scroll(scroller);
    expect(clearPosition).toHaveBeenCalledWith('c1');
    expect(savePosition).toHaveBeenCalledTimes(1);
  });

  it('saves the next position immediately after clearing at the bottom', () => {
    const rowHeight = 100;
    const layout = { ids: ['m1', 'm2', 'm3'], scrollTop: 0, clientHeight: 100 };

    useChatStore.setState({
      messages: { c1: layout.ids.map((id, index) => message(id, String(index + 1))) },
      hasMore: { c1: false },
      hasMoreNewer: { c1: false },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      newerErrors: {},
      loadingMessages: false,
      focus: null,
    });

    const savePosition = vi.fn();
    const clearPosition = vi.fn();
    act(() => {
      useChatStore.setState({ savePosition, clearPosition });
    });

    const { container } = render(React.createElement(MessageList, { conversation }));
    const scroller = container.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    if (!scroller) throw new Error('message scroller missing');
    mockScrollLayout(scroller, layout, rowHeight);

    layout.scrollTop = 0;
    fireEvent.scroll(scroller);
    expect(savePosition).toHaveBeenCalledTimes(1);

    layout.scrollTop = layout.ids.length * rowHeight;
    fireEvent.scroll(scroller);
    expect(clearPosition).toHaveBeenCalledWith('c1');

    // Scrolling straight back up lands inside the old 400 ms save window; the
    // clear must reset it, or this place is never stored and a reload opens at
    // the newest row instead of here.
    layout.scrollTop = 0;
    fireEvent.scroll(scroller);
    expect(savePosition).toHaveBeenCalledTimes(2);
    expect(savePosition).toHaveBeenLastCalledWith('c1', 'm1', '1');
  });

  it('keeps a search hit centred once the jump settles', () => {
    // jsdom has no layout, so model a ten-row thread whose rows move with the
    // viewport. Centring writes scrollTop outside the scroll handler; if the
    // anchor is not re-read there, the next layout pass (after clearing the
    // focus) restores the pre-jump offset and pulls the hit back out of view.
    const rowHeight = 100;
    const clientHeight = 400;
    const ids = Array.from({ length: 10 }, (_, index) => `m${index + 1}`);
    const position = (id: string) => ids.indexOf(id) * rowHeight;

    useChatStore.setState({
      messages: {
        c1: ids.map((id, index) => message(id, String(index + 1))),
      },
      hasMore: { c1: false },
      hasMoreNewer: { c1: true },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      newerErrors: {},
      loadingMessages: false,
      focus: null,
    });

    const { container } = render(React.createElement(MessageList, { conversation }));
    const scroller = container.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    if (!scroller) throw new Error('message scroller missing');

    const layout = { ids, scrollTop: 0, clientHeight };
    mockScrollLayout(scroller, layout, rowHeight);

    (
      Element.prototype as unknown as {
        scrollIntoView: (options?: ScrollIntoViewOptions) => void;
      }
    ).scrollIntoView = function (this: Element, options?: ScrollIntoViewOptions) {
      const id = (this as HTMLElement).dataset.messageId;
      if (!id || options?.block !== 'center') return;
      layout.scrollTop = position(id) + rowHeight / 2 - clientHeight / 2;
    };

    act(() => {
      useChatStore.setState({ focus: { conversationId: 'c1', messageId: 'm5' } });
    });

    const hit = scroller.querySelector<HTMLElement>('[data-message-id="m5"]')!;
    const rect = hit.getBoundingClientRect();
    expect(rect.top).toBeGreaterThanOrEqual(0);
    expect(rect.bottom).toBeLessThanOrEqual(clientHeight);
    expect(rect.top + rect.height / 2).toBe(clientHeight / 2);
  });

  it('counts a burst that trims the row the reader last saw', () => {
    const rowHeight = 100;
    const layout = { ids: ['m1', 'm2', 'm3'], scrollTop: 0, clientHeight: 100 };

    useChatStore.setState({
      messages: { c1: layout.ids.map((id, index) => message(id, String(index + 1))) },
      hasMore: { c1: false },
      // No forward page to offer, so only the count can raise the pill.
      hasMoreNewer: { c1: false },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      newerErrors: {},
      loadingMessages: false,
      focus: null,
    });

    const { container } = render(React.createElement(MessageList, { conversation }));
    const scroller = container.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    if (!scroller) throw new Error('message scroller missing');
    const patchRows = mockScrollLayout(scroller, layout, rowHeight);

    // Park the reader at the top, away from the newest row.
    layout.scrollTop = 0;
    fireEvent.scroll(scroller);
    // Let the list record the starting height before it changes.
    act(() => {
      useChatStore.setState((state) => ({ messages: { c1: [...state.messages.c1!] } }));
    });
    expect(
      screen.queryByRole('button', { name: /jump to latest|new message/i }),
    ).toBeNull();

    // Three live messages replace the whole window: the row the reader last saw
    // is gone, so a count read back from that id would come out zero and the
    // pill would vanish precisely when the most arrived.
    layout.ids = ['n1', 'n2', 'n3'];
    act(() => {
      useChatStore.setState({
        messages: {
          c1: ['n1', 'n2', 'n3'].map((id, index) => message(id, String(index + 4))),
        },
      });
    });
    patchRows();

    expect(screen.getByRole('button', { name: '3 new messages' })).toBeTruthy();
  });

  it('clears the unseen count once the reader reaches the newest row again', () => {
    const rowHeight = 100;
    const layout = { ids: ['m1', 'm2', 'm3'], scrollTop: 200, clientHeight: 100 };

    useChatStore.setState({
      messages: { c1: layout.ids.map((id, index) => message(id, String(index + 1))) },
      hasMore: { c1: false },
      // No forward page, so only the count can raise the pill.
      hasMoreNewer: { c1: false },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      newerErrors: {},
      loadingMessages: false,
      focus: null,
    });

    const { container } = render(React.createElement(MessageList, { conversation }));
    const scroller = container.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    if (!scroller) throw new Error('message scroller missing');
    const patchRows = mockScrollLayout(scroller, layout, rowHeight);

    // The thread opens at its newest row; scrolling away starts the count.
    fireEvent.scroll(scroller);
    layout.scrollTop = 0;
    fireEvent.scroll(scroller);

    layout.ids = ['m1', 'm2', 'm3', 'm4'];
    act(() => {
      useChatStore.setState({
        messages: {
          c1: layout.ids.map((id, index) => message(id, String(index + 1))),
        },
      });
    });
    patchRows();
    expect(screen.getByRole('button', { name: '1 new message' })).toBeTruthy();

    // Scrolling back down to the newest row is the same reading as pressing the
    // pill: those arrivals have been seen, so the count must not survive.
    layout.scrollTop = layout.ids.length * rowHeight;
    fireEvent.scroll(scroller);
    expect(
      screen.queryByRole('button', { name: /jump to latest|new message/i }),
    ).toBeNull();

    // Leaving again with nothing new must not hand the reader the messages they
    // already read a second time.
    layout.scrollTop = 0;
    fireEvent.scroll(scroller);
    expect(
      screen.queryByRole('button', { name: /jump to latest|new message/i }),
    ).toBeNull();
  });

  it('does not follow the typing row from the 160-220px band', () => {
    const rowHeight = 100;
    const layout = { ids: ['m1', 'm2', 'm3', 'm4', 'm5'], scrollTop: 0, clientHeight: 250 };

    useChatStore.setState({
      messages: { c1: layout.ids.map((id, index) => message(id, String(index + 1))) },
      hasMore: { c1: false },
      hasMoreNewer: { c1: false },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      newerErrors: {},
      loadingMessages: false,
      focus: null,
    });

    const { container } = render(React.createElement(MessageList, { conversation }));
    const scroller = container.querySelector(
      '[data-testid="message-scroller"]',
    ) as HTMLElement;
    if (!scroller) throw new Error('message scroller missing');
    mockScrollLayout(scroller, layout, rowHeight);

    // 70px down a 500px thread in a 250px viewport leaves 180px below the
    // reader: inside the old 220px "near bottom" rule, outside the pinned band.
    layout.scrollTop = 70;
    fireEvent.scroll(scroller);
    vi.mocked(Element.prototype.scrollIntoView).mockClear();

    act(() => {
      useChatStore.setState({
        typing: {
          c1: [
            {
              conversationId: 'c1',
              userId: 'u2',
              displayName: 'Peer',
              until: Date.now() + 5000,
            },
          ],
        },
      });
    });

    expect(scroller.scrollTop).toBe(70);
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it('marks the first unread message and jumps to it (WP-F F7)', () => {
    const unreadConversation = { ...conversation, unreadCount: 2 } as ConversationDTO;
    useChatStore.setState({
      messages: {
        c1: [
          message('m1', '1', 'peer'),
          message('m2', '2', 'me'),
          message('m3', '3', 'peer'),
          message('m4', '4', 'peer'),
        ],
      },
      hasMore: { c1: false },
      hasMoreNewer: { c1: false },
      loaded: { c1: true },
      typing: {},
      sendErrors: {},
      newerErrors: {},
      loadingMessages: false,
      focus: null,
    });
    const { container } = render(React.createElement(MessageList, { conversation: unreadConversation }));

    const separator = screen.getByRole('separator', { name: '2 new messages' });
    expect(separator.textContent).toContain('2 new messages');
    const unreadRow = container.querySelector('[data-message-id="m3"]') as HTMLElement;
    expect(unreadRow.contains(separator)).toBe(true);
    expect(container.querySelector('[data-message-id="m1"]')?.contains(separator)).toBe(false);

    const jump = screen.getByRole('button', { name: 'Jump to first unread (2)' });
    expect(jump.className).toContain('min-h-11');
    const scrollIntoView = vi.fn();
    unreadRow.scrollIntoView = scrollIntoView;
    fireEvent.click(jump);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    expect(screen.queryByRole('button', { name: /Jump to first unread/ })).toBeNull();
  });

  it('shows no unread divider or jump button when the chat opens fully read', () => {
    renderList();
    expect(screen.queryByRole('separator')).toBeNull();
    expect(screen.queryByRole('button', { name: /Jump to first unread/ })).toBeNull();
  });
});
