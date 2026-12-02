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
  /** Another tab read the calls; clear the rows this tab had not stamped yet. */
  applyRemoteRead: (readAt: string, unreadCount: number) => void;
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
    // Anything already on screen when the request went out and absent from the
    // response was read elsewhere (another tab or device): the server feed is
    // unread-only, so keeping it would leave a stale badge after a reconnect.
    const requestedAt = Date.now();
    try {
      const feed = await api.get<NotificationFeedDTO>('/v1/notifications');
      set((current) => {
        const known = new Set(feed.notifications.map((row) => row.id));
        const pending = current.notifications.filter(
          (row) =>
            !known.has(row.id) && !row.readAt && Date.parse(row.createdAt) >= requestedAt,
        );
        return {
          notifications: [...pending, ...feed.notifications],
          unreadCount: feed.unreadCount + pending.length,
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

  applyRemoteRead: (readAt, unreadCount) =>
    set((state) => {
      const at = Date.parse(readAt);
      if (!Number.isFinite(at)) return {};

      // The event carries the instant the server wrote the read, so a miss that
      // lands after it stays counted instead of being cleared by a late event.
      let changed = false;
      const notifications = state.notifications.map((row) => {
        if (row.readAt || Date.parse(row.createdAt) > at) return row;
        changed = true;
        return { ...row, readAt };
      });

      // Take the server's remainder instead of subtracting the rows held here:
      // the feed stops at 20, so a badge above that would otherwise keep a
      // phantom count forever after another tab read its calls.
      const remaining = Math.max(0, unreadCount);
      if (!changed && remaining === state.unreadCount) return {};
      return { notifications, unreadCount: remaining };
    }),

  reset: () => set({ ...initialState }),
}));
