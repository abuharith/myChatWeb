import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageDTO, MessageSearchHit, MessageSearchPage } from '@voidlink/shared';

const apiGet = vi.hoisted(() => vi.fn());
const focusMessage = vi.hoisted(() => vi.fn());

vi.mock('../lib/api', () => ({
  api: { get: apiGet, post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

vi.mock('./chat', () => ({
  useChatStore: { getState: () => ({ focusMessage }) },
}));

import { useSearchStore } from './search';

function message(id: string, conversationId = 'c1'): MessageDTO {
  return {
    id,
    clientId: `client-${id}`,
    conversationId,
    seq: String(id.replace(/\D/g, '') || '1'),
    type: 'TEXT',
    body: `body ${id}`,
    encrypted: false,
    sender: {
      id: 'peer',
      username: 'peer',
      displayName: 'Rune',
      avatarUrl: null,
      presence: 'ONLINE',
      lastSeenAt: null,
    },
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

function hit(id: string, conversationId = 'c1'): MessageSearchHit {
  return { message: message(id, conversationId), snippet: `the \u0001monolith\u0002 ${id}` };
}

const page = (
  hits: MessageSearchHit[],
  hasMore = false,
  nextCursor: string | null = null,
): MessageSearchPage => ({ hits, hasMore, nextCursor });

describe('search store', () => {
  beforeEach(() => {
    useSearchStore.getState().reset();
    apiGet.mockReset();
    focusMessage.mockReset();
  });

  it('does not hit the API for a query shorter than two characters', async () => {
    useSearchStore.getState().setQuery('a');
    await useSearchStore.getState().search();

    expect(apiGet).not.toHaveBeenCalled();
    expect(useSearchStore.getState().hits).toEqual([]);
  });

  it('requests the search endpoint and stores the page', async () => {
    apiGet.mockResolvedValue(page([hit('m1')], true, '0.5:12'));

    useSearchStore.getState().setQuery('  monolith  ');
    await useSearchStore.getState().search();

    expect(apiGet).toHaveBeenCalledWith('/v1/messages/search?q=monolith&limit=20');
    const state = useSearchStore.getState();
    expect(state.hits.map((row) => row.message.id)).toEqual(['m1']);
    expect(state.hasMore).toBe(true);
    expect(state.nextCursor).toBe('0.5:12');
    expect(state.loading).toBe(false);
  });

  it('sends the conversation filter when the user narrows the search', async () => {
    apiGet.mockResolvedValue(page([hit('m1')]));

    useSearchStore.getState().setConversationId('conv-9');
    useSearchStore.getState().setQuery('monolith');
    await useSearchStore.getState().search();

    expect(apiGet).toHaveBeenCalledWith(
      '/v1/messages/search?q=monolith&limit=20&conversationId=conv-9',
    );
  });

  it('ignores an answer for a query the user has already replaced', async () => {
    let resolveOld!: (value: MessageSearchPage) => void;
    apiGet.mockReturnValueOnce(
      new Promise<MessageSearchPage>((resolve) => {
        resolveOld = resolve;
      }),
    );

    useSearchStore.getState().setQuery('old query');
    const stale = useSearchStore.getState().search();

    useSearchStore.getState().setQuery('new query');
    apiGet.mockResolvedValueOnce(page([hit('new')]));
    await useSearchStore.getState().search();

    resolveOld(page([hit('old')]));
    await stale;

    expect(useSearchStore.getState().hits.map((row) => row.message.id)).toEqual(['new']);
  });

  it('appends the next page with the cursor and drops repeats', async () => {
    apiGet.mockResolvedValueOnce(page([hit('m1')], true, '0.5:12'));
    useSearchStore.getState().setQuery('monolith');
    await useSearchStore.getState().search();

    apiGet.mockResolvedValueOnce(page([hit('m1'), hit('m2')]));
    await useSearchStore.getState().loadMore();

    expect(apiGet.mock.calls[1]?.[0]).toBe(
      '/v1/messages/search?q=monolith&limit=20&cursor=0.5%3A12',
    );
    const state = useSearchStore.getState();
    expect(state.hits.map((row) => row.message.id)).toEqual(['m1', 'm2']);
    expect(state.hasMore).toBe(false);
    expect(state.nextCursor).toBeNull();
  });

  it('reports a failure without keeping half a result set', async () => {
    apiGet.mockRejectedValue(new Error('the archive is sealed'));

    useSearchStore.getState().setQuery('monolith');
    await useSearchStore.getState().search();

    const state = useSearchStore.getState();
    expect(state.error).toBe('the archive is sealed');
    expect(state.loading).toBe(false);
    expect(state.hits).toEqual([]);
  });

  it('jumps to a hit through the chat store with its conversation, id and seq', async () => {
    await useSearchStore.getState().jumpTo(hit('m7'));

    expect(focusMessage).toHaveBeenCalledWith('c1', 'm7', '7');
  });
});
