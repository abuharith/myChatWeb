import { create } from 'zustand';
import type { StarredMessageDTO, StarredMessagesPage } from '@voidlink/shared';
import { api } from '../lib/api';
import { useChatStore } from './chat';

const PAGE_SIZE = 20;

interface StarredState {
  items: StarredMessageDTO[];
  hasMore: boolean;
  nextCursor: string | null;
  loading: boolean;
  /** True after the first answer for the current open. */
  loaded: boolean;
  error: string | null;
  /** Bumped by every load so a slow answer cannot overwrite a newer one. */
  epoch: number;
  load: () => Promise<void>;
  loadMore: () => Promise<void>;
  jumpTo: (item: StarredMessageDTO) => Promise<void>;
  reset: () => void;
}

function endpoint(cursor: string | null): string {
  const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (cursor) params.set('cursor', cursor);
  return `/v1/messages/starred?${params.toString()}`;
}

export const useStarredStore = create<StarredState>((set, get) => ({
  items: [],
  hasMore: false,
  nextCursor: null,
  loading: false,
  loaded: false,
  error: null,
  epoch: 0,

  load: async () => {
    const epoch = get().epoch + 1;
    set({ epoch, loading: true, error: null });
    try {
      const page = await api.get<StarredMessagesPage>(endpoint(null));
      if (get().epoch !== epoch) return;
      set({
        items: page.items,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
        loading: false,
        loaded: true,
      });
    } catch (error) {
      if (get().epoch !== epoch) return;
      set({
        items: [],
        hasMore: false,
        nextCursor: null,
        loading: false,
        loaded: true,
        error: error instanceof Error ? error.message : 'Could not load starred messages',
      });
    }
  },

  loadMore: async () => {
    const state = get();
    if (!state.hasMore || !state.nextCursor || state.loading) return;
    const epoch = state.epoch;
    set({ loading: true });
    try {
      const page = await api.get<StarredMessagesPage>(endpoint(state.nextCursor));
      if (get().epoch !== epoch) return;
      const seen = new Set(get().items.map((item) => item.message.id));
      set({
        items: [
          ...get().items,
          ...page.items.filter((item) => !seen.has(item.message.id)),
        ],
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
        loading: false,
      });
    } catch (error) {
      if (get().epoch !== epoch) return;
      set({
        loading: false,
        error: error instanceof Error ? error.message : 'Could not load more starred messages',
      });
    }
  },

  jumpTo: async (item) => {
    await useChatStore
      .getState()
      .focusMessage(item.conversationId, item.message.id, item.message.seq);
  },

  reset: () =>
    set((state) => ({
      items: [],
      hasMore: false,
      nextCursor: null,
      loading: false,
      loaded: false,
      error: null,
      epoch: state.epoch + 1,
    })),
}));
