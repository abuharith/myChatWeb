import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallNotificationDTO } from '@voidlink/shared';

const apiGet = vi.hoisted(() => vi.fn());
const apiPost = vi.hoisted(() => vi.fn());

vi.mock('../lib/api', () => ({
  api: { get: apiGet, post: apiPost, patch: vi.fn(), delete: vi.fn() },
}));

import { useNotificationStore } from './notifications';

function notification(id: string, readAt: string | null = null): CallNotificationDTO {
  return {
    id,
    callId: `call-${id}`,
    conversationId: 'conv-1',
    kind: 'AUDIO',
    outcome: 'MISSED',
    from: { id: 'peer', displayName: 'Peer', avatarUrl: null },
    createdAt: new Date().toISOString(),
    readAt,
  };
}

describe('notification store', () => {
  beforeEach(() => {
    useNotificationStore.getState().reset();
    apiGet.mockReset();
    apiPost.mockReset();
  });

  it('counts a pushed miss once, even when the socket replays it', () => {
    const push = (row: CallNotificationDTO) => useNotificationStore.getState().receive(row);

    push(notification('one'));
    push(notification('one'));
    push(notification('two'));

    expect(useNotificationStore.getState().unreadCount).toBe(2);
    expect(useNotificationStore.getState().notifications.map((row) => row.id)).toEqual([
      'two',
      'one',
    ]);
  });

  it('never counts an already-read notification', () => {
    useNotificationStore.getState().receive(notification('read', new Date().toISOString()));
    expect(useNotificationStore.getState().unreadCount).toBe(0);
  });

  it('replaces the badge with the server feed', async () => {
    apiGet.mockResolvedValue({
      notifications: [notification('a'), notification('b')],
      unreadCount: 2,
    });

    await useNotificationStore.getState().load();

    expect(apiGet).toHaveBeenCalledWith('/v1/notifications');
    expect(useNotificationStore.getState().unreadCount).toBe(2);
    expect(useNotificationStore.getState().loaded).toBe(true);
  });

  it('keeps a notification pushed while the feed was in flight', async () => {
    let resolveFeed!: (feed: {
      notifications: CallNotificationDTO[];
      unreadCount: number;
    }) => void;
    apiGet.mockReturnValue(
      new Promise((resolve) => {
        resolveFeed = resolve;
      }),
    );

    const loading = useNotificationStore.getState().load();
    useNotificationStore.getState().receive(notification('live'));
    resolveFeed({ notifications: [notification('stored')], unreadCount: 1 });
    await loading;

    const state = useNotificationStore.getState();
    expect(state.notifications.map((row) => row.id)).toEqual(['live', 'stored']);
    expect(state.unreadCount).toBe(2);
  });

  it('clears the badge and stamps the rows read when Calls opens', async () => {
    apiPost.mockResolvedValue({ notifications: [], unreadCount: 0 });
    useNotificationStore.getState().receive(notification('one'));

    await useNotificationStore.getState().markAllRead();

    expect(apiPost).toHaveBeenCalledWith('/v1/notifications/read');
    expect(useNotificationStore.getState().unreadCount).toBe(0);
    expect(useNotificationStore.getState().notifications[0]?.readAt).toEqual(
      expect.any(String),
    );
  });

  it('keeps the badge clear even if marking read fails, and resets on logout', async () => {
    apiPost.mockRejectedValue(new Error('offline'));
    useNotificationStore.getState().receive(notification('one'));
    await useNotificationStore.getState().markAllRead();
    expect(useNotificationStore.getState().unreadCount).toBe(0);

    useNotificationStore.getState().reset();
    expect(useNotificationStore.getState().notifications).toEqual([]);
    expect(useNotificationStore.getState().loaded).toBe(false);
  });
});
