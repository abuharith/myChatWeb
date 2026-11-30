import { create } from 'zustand';
import type { CallNotificationDTO, NotificationFeedDTO } from '@voidlink/shared';
import { api } from '../lib/api';

interface NotificationState {
  unreadCount: number;
  notifications: CallNotificationDTO[];
  loaded: boolean;
  loading: boolean;
  error: string | null;
  load: () => Promise<void>;
  markAllRead: () => Promise<void>;
  receive: (notification: CallNotificationDTO) => void;
  reset: () => void;
}

const initialState = {
  unreadCount: 0,
  notifications: [] as CallNotificationDTO[],
  loaded: false,
  loading: false,
  error: null as string | null,
};

/**
 * Missed-call notifications behind the Calls badge. The socket pushes new ones,
 * the feed reconciles on boot, and opening Calls marks them read.
 */
export const useNotificationStore = create<NotificationState>((set, get) => ({
  ...initialState,

  load: async () => {
    set({ loading: true });
    try {
      const feed = await api.get<NotificationFeedDTO>('/v1/notifications');
      // A notification pushed while this request was in flight is newer than
      // the feed, so it must survive the reconcile instead of being overwritten.
      set((current) => {
        const known = new Set(feed.notifications.map((row) => row.id));
        const pending = current.notifications.filter((row) => !known.has(row.id));
        return {
          notifications: [...pending, ...feed.notifications],
          unreadCount: feed.unreadCount + pending.filter((row) => !row.readAt).length,
          loaded: true,
          loading: false,
          error: null,
        };
      });
    } catch {
      set({ loading: false, error: 'Could not load call notifications' });
    }
  },

  markAllRead: async () => {
    const state = get();
    if (state.unreadCount === 0 && state.notifications.every((row) => row.readAt)) return;

    const readAt = new Date().toISOString();
    // Optimistic: the badge clears now, and the next load reconciles the ledger.
    set((current) => ({
      unreadCount: 0,
      notifications: current.notifications.map((row) =>
        row.readAt ? row : { ...row, readAt },
      ),
    }));
    try {
      await api.post('/v1/notifications/read');
    } catch {
      // The badge stays clear; a later load restores the server's truth.
    }
  },

  receive: (notification) =>
    set((state) => {
      // Reconnects and duplicate emits replay the same notification id.
      if (state.notifications.some((row) => row.id === notification.id)) return {};
      return {
        notifications: [notification, ...state.notifications],
        unreadCount: notification.readAt ? state.unreadCount : state.unreadCount + 1,
        loaded: true,
      };
    }),

  reset: () => set({ ...initialState }),
}));
