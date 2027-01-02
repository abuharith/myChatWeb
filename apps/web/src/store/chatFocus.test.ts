// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageDTO, MessagePage } from '@voidlink/shared';

const apiGet = vi.hoisted(() => vi.fn());
const emit = vi.hoisted(() => vi.fn());

vi.mock('../lib/api', () => ({
  api: { get: apiGet, post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

vi.mock('../lib/socket', () => ({
  connectRealtime: vi.fn(),
  disconnectRealtime: vi.fn(),
  getChatSocket: () => ({ connected: true, emit }),
  getSignalingSocket: () => null,
}));

vi.mock('./call', () => ({
  bindCallSocket: vi.fn(),
  resetCallSession: vi.fn(),
}));

import { MAX_WINDOW_MESSAGES, useChatStore } from './chat';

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

const page = (messages: MessageDTO[], hasMore = false): MessagePage => ({
  messages,
  hasMore,
});

describe('chat store jump-to-message and paging', () => {
  beforeEach(() => {
    apiGet.mockReset();
    emit.mockReset();
    useChatStore.setState({
      userId: 'me',
      conversations: [],
      messages: {},
      hasMore: {},
      hasMoreNewer: {},
      loaded: {},
      activeId: null,
      presence: {},
      typing: {},
      online: true,
      loadingConversations: false,
      loadingMessages: false,
      error: null,
      sendErrors: {},
      newerErrors: {},
      queue: [],
      focus: null,
    });
  });

  it('flashes an already loaded message without another request', async () => {
    useChatStore.setState({
      messages: { c1: [message('m1', '42')] },
      loaded: { c1: true },
    });

    await useChatStore.getState().focusMessage('c1', 'm1', '42');

    expect(apiGet).not.toHaveBeenCalled();
    expect(useChatStore.getState().focus).toEqual({
      conversationId: 'c1',
      messageId: 'm1',
    });
    expect(useChatStore.getState().activeId).toBe('c1');
    expect(emit).toHaveBeenCalledWith('conversation:join', { conversationId: 'c1' });
  });

  it('merges the pages before and after the hit so the thread stays whole', async () => {
    apiGet
      .mockResolvedValueOnce(page([message('m0', '41'), message('m1', '42')], true))
      .mockResolvedValueOnce(page([message('m2', '43'), message('m3', '44')], true));

    await useChatStore.getState().focusMessage('c1', 'm1', '42');

    expect(apiGet.mock.calls[0]?.[0]).toBe('/v1/conversations/c1/messages?before=43');
    expect(apiGet.mock.calls[1]?.[0]).toBe('/v1/conversations/c1/messages?after=42');

    const state = useChatStore.getState();
    expect(state.messages.c1?.map((row) => row.id)).toEqual(['m0', 'm1', 'm2', 'm3']);
    expect(state.hasMore.c1).toBe(true);
    expect(state.hasMoreNewer.c1).toBe(true);
    expect(state.focus?.messageId).toBe('m1');
    expect(state.loadingMessages).toBe(false);
  });

  it('keeps the newest jump when two pages are in flight', async () => {
    let resolveFirst!: (value: MessagePage) => void;
    apiGet.mockReturnValueOnce(
      new Promise<MessagePage>((resolve) => {
        resolveFirst = resolve;
      }),
    );

    const first = useChatStore.getState().focusMessage('c1', 'old', '10');
    apiGet.mockResolvedValueOnce(page([message('new', '99')]));
    apiGet.mockResolvedValueOnce(page([]));
    await useChatStore.getState().focusMessage('c1', 'new', '99');

    resolveFirst(page([message('old', '10')]));
    await first;

    const state = useChatStore.getState();
    expect(state.messages.c1?.map((row) => row.id)).toEqual(['new']);
    expect(state.focus?.messageId).toBe('new');
  });

  it('leaves the thread alone when the hit is no longer on the page', async () => {
    useChatStore.setState({ messages: { c1: [message('keep', '90')] } });
    apiGet.mockResolvedValue(page([message('m0', '41')]));

    await useChatStore.getState().focusMessage('c1', 'gone', '42');

    const state = useChatStore.getState();
    expect(state.focus).toBeNull();
    expect(state.messages.c1?.map((row) => row.id)).toEqual(['keep']);
    expect(apiGet).toHaveBeenCalledTimes(1);
  });

  it('pages forwards from the newest loaded row and merges by id', async () => {
    useChatStore.setState({
      messages: { c1: [message('m1', '42')] },
      hasMoreNewer: { c1: true },
    });
    apiGet.mockResolvedValue(page([message('m1', '42'), message('m2', '43')], false));

    await useChatStore.getState().loadNewer('c1');

    expect(apiGet).toHaveBeenCalledWith('/v1/conversations/c1/messages?after=42');
    const state = useChatStore.getState();
    expect(state.messages.c1?.map((row) => row.id)).toEqual(['m1', 'm2']);
    expect(state.hasMoreNewer.c1).toBe(false);
  });

  it('uses the highest sequence as the forward cursor, not the last row', async () => {
    useChatStore.setState({
      messages: { c1: [message('m2', '43'), message('m1', '42')] },
      hasMoreNewer: { c1: true },
    });
    apiGet.mockResolvedValue(page([]));

    await useChatStore.getState().loadNewer('c1');

    expect(apiGet).toHaveBeenCalledWith('/v1/conversations/c1/messages?after=43');
  });

  it('does not page forwards from an optimistic row with seq 0', async () => {
    const optimistic = { ...message('temp-client', '0'), id: 'temp-client' };
    useChatStore.setState({
      messages: { c1: [message('m1', '42'), optimistic] },
      hasMoreNewer: { c1: true },
    });

    await useChatStore.getState().loadNewer('c1');

    expect(apiGet).toHaveBeenCalledWith('/v1/conversations/c1/messages?after=42');
  });

  it('keeps a failed forward page retryable and reports it inline', async () => {
    useChatStore.setState({
      messages: { c1: [message('m1', '42')] },
      hasMoreNewer: { c1: true },
    });
    apiGet.mockRejectedValue(new Error('offline'));

    await useChatStore.getState().loadNewer('c1');

    const state = useChatStore.getState();
    expect(state.messages.c1?.map((row) => row.id)).toEqual(['m1']);
    expect(state.hasMoreNewer.c1).toBe(true);
    expect(state.newerErrors.c1).toBe('Could not load newer messages');
    expect(state.error).toBeNull();
    expect(state.loadingMessages).toBe(false);
  });

  it('drops the oldest rows from the window when a forward page overflows it', async () => {
    const rows = Array.from({ length: MAX_WINDOW_MESSAGES }, (_, index) =>
      message(`m${index + 1}`, String(index + 1)),
    );
    useChatStore.setState({ messages: { c1: rows }, hasMoreNewer: { c1: true } });
    apiGet.mockResolvedValue(
      page(
        [121, 122, 123, 124, 125].map((seq) => message(`m${seq}`, String(seq))),
        false,
      ),
    );

    await useChatStore.getState().loadNewer('c1');

    const state = useChatStore.getState();
    expect(state.messages.c1).toHaveLength(MAX_WINDOW_MESSAGES);
    expect(state.messages.c1?.[0]?.id).toBe('m6');
    expect(state.messages.c1?.at(-1)?.id).toBe('m125');
    // Rows left the window above, so older history is reachable again.
    expect(state.hasMore.c1).toBe(true);
    expect(state.hasMoreNewer.c1).toBe(false);
  });

  it('drops the newest rows when a backward page overflows the window', async () => {
    const rows = Array.from({ length: MAX_WINDOW_MESSAGES }, (_, index) =>
      message(`m${index + 1}`, String(index + 1)),
    );
    useChatStore.setState({ messages: { c1: rows } });
    apiGet.mockResolvedValue(
      page(
        Array.from({ length: 5 }, (_, index) => message(`m${index}`, String(index))),
        true,
      ),
    );

    await useChatStore.getState().loadMessages('c1', '1');

    const state = useChatStore.getState();
    expect(state.messages.c1).toHaveLength(MAX_WINDOW_MESSAGES);
    expect(state.messages.c1?.[0]?.id).toBe('m0');
    expect(state.messages.c1?.at(-1)?.id).toBe('m119');
    // The newest rows were dropped, so forward paging can fetch them again.
    expect(state.hasMoreNewer.c1).toBe(true);
    expect(state.hasMore.c1).toBe(true);
  });

  it('clears an inline forward-page error when the thread is loaded fresh', async () => {
    useChatStore.setState({
      newerErrors: { c1: 'Could not load newer messages' },
      hasMoreNewer: { c1: true },
    });
    apiGet.mockResolvedValue(page([message('m1', '42')]));

    await useChatStore.getState().loadMessages('c1');

    expect(useChatStore.getState().newerErrors.c1).toBeUndefined();
  });

  it('reopens older history when a live message pushes the window past its cap', () => {
    const rows = Array.from({ length: MAX_WINDOW_MESSAGES }, (_, index) =>
      message(`m${index + 1}`, String(index + 1)),
    );
    useChatStore.setState({ messages: { c1: rows }, hasMore: { c1: false } });

    useChatStore.getState().receive(message('m121', '121'));

    const state = useChatStore.getState();
    expect(state.messages.c1).toHaveLength(MAX_WINDOW_MESSAGES);
    expect(state.messages.c1?.[0]?.id).toBe('m2');
    expect(state.messages.c1?.at(-1)?.id).toBe('m121');
    // The row dropped off the top has to stay pageable.
    expect(state.hasMore.c1).toBe(true);
  });

  it('clears the jump when the user picks a conversation', async () => {
    useChatStore.setState({ focus: { conversationId: 'c1', messageId: 'm1' } });

    useChatStore.getState().select('c1');

    expect(useChatStore.getState().focus).toBeNull();
  });

  it('clears the flash marker once it has been consumed', () => {
    useChatStore.setState({ focus: { conversationId: 'c1', messageId: 'm1' } });

    useChatStore.getState().clearFocus();

    expect(useChatStore.getState().focus).toBeNull();
  });

  it('caps the jump window and keeps the hit inside it', async () => {
    // A jump merges two pages at once, so it is the one path where the window
    // could grow past its bound; the hit has to survive the slice.
    const older = Array.from({ length: 80 }, (_, index) =>
      message(`o${index}`, String(index + 1)),
    );
    const newer = Array.from({ length: 80 }, (_, index) =>
      message(`n${index}`, String(index + 82)),
    );
    apiGet
      .mockResolvedValueOnce(page([...older, message('hit', '81')], true))
      .mockResolvedValueOnce(page(newer, true));

    await useChatStore.getState().focusMessage('c1', 'hit', '81');

    const state = useChatStore.getState();
    const rows = state.messages.c1 ?? [];
    expect(rows).toHaveLength(MAX_WINDOW_MESSAGES);
    expect(rows.some((row) => row.id === 'hit')).toBe(true);
    // Rows were dropped from both edges, and both cursors have to say so.
    expect(state.hasMore.c1).toBe(true);
    expect(state.hasMoreNewer.c1).toBe(true);
    expect(state.focus?.messageId).toBe('hit');
  });

  it('reloads the newest page when the reader jumps to the latest message', async () => {
    const rows = Array.from({ length: 30 }, (_, index) =>
      message(`old${index}`, String(index + 1)),
    );
    useChatStore.setState({
      messages: { c1: rows },
      hasMore: { c1: true },
      hasMoreNewer: { c1: true },
      focus: { conversationId: 'c1', messageId: 'old0' },
    });
    apiGet.mockResolvedValue(page([message('fresh', '500')], false));

    await expect(useChatStore.getState().jumpToLatest('c1')).resolves.toBe(true);

    expect(apiGet).toHaveBeenCalledWith('/v1/conversations/c1/messages');
    const state = useChatStore.getState();
    expect(state.messages.c1?.map((row) => row.id)).toEqual(['fresh']);
    expect(state.hasMoreNewer.c1).toBe(false);
    expect(state.focus).toBeNull();
  });

  it('reports a failed jump to the latest page and keeps the thread intact', async () => {
    useChatStore.setState({
      messages: { c1: [message('old', '1')] },
      hasMoreNewer: { c1: true },
    });
    apiGet.mockRejectedValue(new Error('offline'));

    await expect(useChatStore.getState().jumpToLatest('c1')).resolves.toBe(false);

    const state = useChatStore.getState();
    expect(state.messages.c1?.map((row) => row.id)).toEqual(['old']);
    expect(state.loadingMessages).toBe(false);
    expect(state.error).toBe('Could not load messages');
  });

  it('reopens a saved reading position instead of the newest row', async () => {
    useChatStore.getState().savePosition('c1', 'm5', '5');
    apiGet
      .mockResolvedValueOnce(page([message('m5', '5')], true))
      .mockResolvedValueOnce(page([message('m6', '6')], false));

    useChatStore.getState().select('c1');

    await vi.waitFor(() => expect(apiGet).toHaveBeenCalledTimes(2));
    // `before` is exclusive, so seq + 1 ends the page on the remembered row.
    expect(apiGet.mock.calls[0]?.[0]).toBe('/v1/conversations/c1/messages?before=6');
    const state = useChatStore.getState();
    expect(state.focus).toEqual({ conversationId: 'c1', messageId: 'm5', silent: true });
    expect(state.messages.c1?.map((row) => row.id)).toEqual(['m5', 'm6']);
  });

  it('reopens at the newest row once the saved position is cleared', async () => {
    useChatStore.getState().savePosition('c1', 'm5', '5');
    // What MessageList does when the reader reaches the bottom: there is no
    // row to return to, so the next open must ask for the newest page.
    useChatStore.getState().clearPosition('c1');
    apiGet.mockResolvedValue(page([message('fresh', '500')], false));

    useChatStore.getState().select('c1');

    await vi.waitFor(() => expect(apiGet).toHaveBeenCalledTimes(1));
    expect(apiGet.mock.calls[0]?.[0]).toBe('/v1/conversations/c1/messages');
    const state = useChatStore.getState();
    expect(state.focus).toBeNull();
    expect(state.messages.c1?.map((row) => row.id)).toEqual(['fresh']);
  });
});
