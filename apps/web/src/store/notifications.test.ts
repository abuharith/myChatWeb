import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallNotificationDTO } from '@voidlink/shared';

const apiGet = vi.hoisted(() => vi.fn());
const apiPost = vi.hoisted(() => vi.fn());

vi.mock('../lib/api', () => ({
  api: { get: apiGet, post: apiPost, patch: vi.fn(), delete: vi.fn() },
}));

import { useNotificationStore } from './notifications';

function notification(
  id: string,
  readAt: string | null = null,
  createdAt = new Date().toISOString(),
): CallNotificationDTO {
  return {
    id,
    callId: `call-${id}`,
    conversationId: 'conv-1',
    kind: 'AUDIO',
    outcome: 'MISSED',
    from: { id: 'peer', displayName: 'Peer', avatarUrl: null },
    createdAt,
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

  it('drops rows another tab read while this tab was offline', async () => {
    // The server feed is unread-only: a row that is no longer in it was read
    // elsewhere, so a reconnect must not keep counting it.
    useNotificationStore
      .getState()
      .receive(notification('stale', null, new Date(Date.now() - 60_000).toISOString()));
    apiGet.mockResolvedValue({ notifications: [], unreadCount: 0 });

    await useNotificationStore.getState().load();

    expect(useNotificationStore.getState().notifications).toEqual([]);
    expect(useNotificationStore.getState().unreadCount).toBe(0);
  });

  it('clears only the rows the other tab marked read', () => {
    const readAt = new Date(Date.now() - 30_000).toISOString();
    useNotificationStore
      .getState()
      .receive(notification('before', null, new Date(Date.now() - 60_000).toISOString()));
    useNotificationStore
      .getState()
      .receive(notification('after', null, new Date(Date.now() - 1_000).toISOString()));
    expect(useNotificationStore.getState().unreadCount).toBe(2);

    useNotificationStore.getState().applyRemoteRead(readAt, 1);

    const state = useNotificationStore.getState();
    expect(state.unreadCount).toBe(1);
    expect(state.notifications.find((row) => row.id === 'before')?.readAt).toBe(readAt);
    expect(state.notifications.find((row) => row.id === 'after')?.readAt).toBeNull();
  });

  it('clears a badge above the 20-row feed cap to the server count exactly', () => {
    for (let index = 0; index < 20; index += 1) {
      useNotificationStore.getState().receive(notification(`row-${index}`));
    }
    // The feed stops at 20 rows while the badge counts every unread miss, so a
    // few of these were never in this tab's list.
    useNotificationStore.setState({ unreadCount: 25 });
    const readAt = new Date().toISOString();

    useNotificationStore.getState().applyRemoteRead(readAt, 0);

    const state = useNotificationStore.getState();
    expect(state.unreadCount).toBe(0);
    expect(state.notifications.every((row) => row.readAt === readAt)).toBe(true);
  });

  it('keeps the rows and count the server still reports after a partial read', () => {
    useNotificationStore
      .getState()
      .receive(notification('kept', null, new Date(Date.now() - 1_000).toISOString()));
    const readAt = new Date(Date.now() - 60_000).toISOString();

    useNotificationStore.getState().applyRemoteRead(readAt, 1);

    const state = useNotificationStore.getState();
    expect(state.unreadCount).toBe(1);
    expect(state.notifications[0]?.readAt).toBeNull();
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
