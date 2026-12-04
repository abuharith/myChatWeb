import { create } from 'zustand';
import type { MessageSearchHit, MessageSearchPage } from '@voidlink/shared';
import { api } from '../lib/api';
import { useChatStore } from './chat';

const PAGE_SIZE = 20;

interface SearchState {
  query: string;
  /** Narrows results to one conversation; null searches every channel. */
  conversationId: string | null;
  hits: MessageSearchHit[];
  hasMore: boolean;
  nextCursor: string | null;
  loading: boolean;
  error: string | null;
  /** Bumped by every new run so a slow answer cannot overwrite a newer one. */
  epoch: number;
  setQuery: (query: string) => void;
  setConversationId: (conversationId: string | null) => void;
  search: () => Promise<void>;
  loadMore: () => Promise<void>;
  jumpTo: (hit: MessageSearchHit) => Promise<void>;
  reset: () => void;
}

function endpoint(
  query: string,
  options: { conversationId?: string | null; cursor?: string | null },
) {
  const params = new URLSearchParams({ q: query, limit: String(PAGE_SIZE) });
  if (options.conversationId) params.set('conversationId', options.conversationId);
  if (options.cursor) params.set('cursor', options.cursor);
  return `/v1/messages/search?${params.toString()}`;
}

export const useSearchStore = create<SearchState>((set, get) => ({
  query: '',
  conversationId: null,
  hits: [],
  hasMore: false,
  nextCursor: null,
  loading: false,
  error: null,
  epoch: 0,

  setQuery: (query) =>
    set((state) => ({
      query,
      epoch: state.epoch + 1,
      hits: [],
      hasMore: false,
      nextCursor: null,
      error: null,
      loading: false,
    })),

  setConversationId: (conversationId) =>
    set((state) => ({
      conversationId,
      epoch: state.epoch + 1,
      hits: [],
      hasMore: false,
      nextCursor: null,
      error: null,
    })),

  search: async () => {
    const { query, conversationId } = get();
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      set({ hits: [], hasMore: false, nextCursor: null, loading: false, error: null });
      return;
    }

    const epoch = get().epoch + 1;
    set({ epoch, loading: true, error: null });

    try {
      const page = await api.get<MessageSearchPage>(endpoint(trimmed, { conversationId }));
      if (get().epoch !== epoch) return;
      set({
        hits: page.hits,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
        loading: false,
      });
    } catch (error) {
      if (get().epoch !== epoch) return;
      set({
        hits: [],
        hasMore: false,
        nextCursor: null,
        loading: false,
        error: error instanceof Error ? error.message : 'Could not search your messages',
      });
    }
  },

  loadMore: async () => {
    const state = get();
    if (!state.hasMore || !state.nextCursor || state.loading) return;

    const epoch = state.epoch;
    set({ loading: true });
    try {
      const page = await api.get<MessageSearchPage>(
        endpoint(state.query.trim(), {
          conversationId: state.conversationId,
          cursor: state.nextCursor,
        }),
      );
      if (get().epoch !== epoch) return;
      const seen = new Set(get().hits.map((hit) => hit.message.id));
      set({
        hits: [...get().hits, ...page.hits.filter((hit) => !seen.has(hit.message.id))],
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
        loading: false,
      });
    } catch (error) {
      if (get().epoch !== epoch) return;
      set({
        loading: false,
        error: error instanceof Error ? error.message : 'Could not load more results',
      });
    }
  },

  jumpTo: async (hit) => {
    await useChatStore
      .getState()
      .focusMessage(hit.message.conversationId, hit.message.id, hit.message.seq);
  },

  reset: () =>
    set((state) => ({
      query: '',
      conversationId: null,
      hits: [],
      hasMore: false,
      nextCursor: null,
      loading: false,
      error: null,
      epoch: state.epoch + 1,
    })),
}));
