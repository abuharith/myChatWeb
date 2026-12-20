import { create } from 'zustand';
import type {
  BlockedUserDTO,
  ContactDTO,
  ReportCategory,
  ReportDTO,
  UserSummaryDTO,
} from '@voidlink/shared';
import { api, ApiError } from '../lib/api';

interface ContactsState {
  contacts: ContactDTO[];
  blocked: BlockedUserDTO[];
  results: UserSummaryDTO[];
  loading: boolean;
  searching: boolean;
  error: string | null;
  load: () => Promise<void>;
  search: (query: string) => Promise<void>;
  clearSearch: () => void;
  add: (userId: string) => Promise<boolean>;
  setFavorite: (userId: string, favorite: boolean) => Promise<boolean>;
  remove: (userId: string) => Promise<boolean>;
  block: (userId: string) => Promise<boolean>;
  unblock: (userId: string) => Promise<boolean>;
  report: (userId: string, category: ReportCategory, details?: string) => Promise<boolean>;
  reset: () => void;
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

export const useContactsStore = create<ContactsState>((set, get) => ({
  contacts: [],
  blocked: [],
  results: [],
  loading: false,
  searching: false,
  error: null,

  load: async () => {
    set({ loading: true, error: null });
    try {
      const [contacts, blocked] = await Promise.all([
        api.get<{ contacts: ContactDTO[] }>('/v1/contacts'),
        api.get<{ blocked: BlockedUserDTO[] }>('/v1/contacts/blocked'),
      ]);
      set({
        contacts: contacts.contacts,
        blocked: blocked.blocked,
        loading: false,
      });
    } catch (error) {
      set({ loading: false, error: messageOf(error, 'Could not load contacts') });
    }
  },

  search: async (query) => {
    const term = query.trim();
    if (term.length < 2) {
      set({ results: [], searching: false });
      return;
    }
    set({ searching: true, error: null });
    try {
      const data = await api.get<{ users: UserSummaryDTO[] }>(
        `/v1/users/search?q=${encodeURIComponent(term)}`,
      );
      set({ results: data.users, searching: false });
    } catch (error) {
      set({ searching: false, error: messageOf(error, 'Could not search accounts') });
    }
  },

  clearSearch: () => set({ results: [], searching: false }),

  add: async (userId) => {
    try {
      const data = await api.post<{ contact: ContactDTO }>('/v1/contacts', { userId });
      set((state) => ({
        contacts: [
          ...state.contacts.filter((c) => c.user.id !== userId),
          data.contact,
        ].sort((a, b) =>
          a.favorite === b.favorite
            ? a.user.displayName.localeCompare(b.user.displayName)
            : a.favorite
              ? -1
              : 1,
        ),
        results: state.results.filter((user) => user.id !== userId),
        error: null,
      }));
      return true;
    } catch (error) {
      set({ error: messageOf(error, 'Could not add that account') });
      return false;
    }
  },

  setFavorite: async (userId, favorite) => {
    const previous = get().contacts;
    set({
      contacts: previous.map((contact) =>
        contact.user.id === userId ? { ...contact, favorite } : contact,
      ),
    });
    try {
      const data = await api.patch<{ contact: ContactDTO }>(`/v1/contacts/${userId}`, {
        favorite,
      });
      set((state) => ({
        contacts: state.contacts.map((contact) =>
          contact.user.id === userId ? data.contact : contact,
        ),
      }));
      return true;
    } catch (error) {
      set({ contacts: previous, error: messageOf(error, 'Could not change that contact') });
      return false;
    }
  },

  remove: async (userId) => {
    const previous = get().contacts;
    set({ contacts: previous.filter((contact) => contact.user.id !== userId) });
    try {
      await api.delete(`/v1/contacts/${userId}`);
      return true;
    } catch (error) {
      set({ contacts: previous, error: messageOf(error, 'Could not remove that contact') });
      return false;
    }
  },

  block: async (userId) => {
    try {
      const data = await api.post<{ blocked: BlockedUserDTO }>('/v1/contacts/blocks', {
        userId,
      });
      set((state) => ({
        contacts: state.contacts.filter((contact) => contact.user.id !== userId),
        blocked: [data.blocked, ...state.blocked.filter((b) => b.user.id !== userId)],
        error: null,
      }));
      return true;
    } catch (error) {
      set({ error: messageOf(error, 'Could not block that account') });
      return false;
    }
  },

  unblock: async (userId) => {
    try {
      await api.delete(`/v1/contacts/blocks/${userId}`);
      set((state) => ({ blocked: state.blocked.filter((b) => b.user.id !== userId) }));
      // A block only hides the contact row. Read both lists again so the
      // restored account shows up now, without a page reload.
      await get().load();
      return true;
    } catch (error) {
      set({ error: messageOf(error, 'Could not unblock that account') });
      return false;
    }
  },

  report: async (userId, category, details) => {
    try {
      await api.post<{ report: ReportDTO }>('/v1/contacts/reports', {
        userId,
        category,
        details: details?.trim() || null,
      });
      return true;
    } catch (error) {
      set({ error: messageOf(error, 'Could not send that report') });
      return false;
    }
  },

  reset: () =>
    set({
      contacts: [],
      blocked: [],
      results: [],
      loading: false,
      searching: false,
      error: null,
    }),
}));
