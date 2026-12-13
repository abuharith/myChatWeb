import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlockedUserDTO, ContactDTO } from '@voidlink/shared';

const apiGet = vi.hoisted(() => vi.fn());
const apiDelete = vi.hoisted(() => vi.fn());

vi.mock('../lib/api', () => ({
  api: { get: apiGet, post: vi.fn(), patch: vi.fn(), delete: apiDelete },
  ApiError: class ApiError extends Error {},
}));

import { useContactsStore } from './contacts';

const friend = {
  id: 'friend-1',
  username: 'rune',
  displayName: 'Rune',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
};

function contact(): ContactDTO {
  return {
    user: friend,
    alias: null,
    favorite: false,
    createdAt: '2026-12-04T10:00:00.000Z',
  };
}

function block(): BlockedUserDTO {
  return { user: friend, reason: 'Too loud', createdAt: '2026-12-04T10:00:00.000Z' };
}

describe('contacts store', () => {
  beforeEach(() => {
    useContactsStore.getState().reset();
    apiGet.mockReset();
    apiDelete.mockReset();
  });

  it('ignores the block until the lists reload, then shows the contact again', async () => {
    // The server keeps the contact row while the block is active, so the two
    // lists are the only truth about what the panels show.
    useContactsStore.setState({ contacts: [], blocked: [block()] });

    apiDelete.mockResolvedValue({ unblocked: true });
    apiGet.mockImplementation((path: string) =>
      Promise.resolve(path === '/v1/contacts' ? { contacts: [contact()] } : { blocked: [] }),
    );

    await useContactsStore.getState().unblock(friend.id);

    expect(apiDelete).toHaveBeenCalledWith(`/v1/contacts/blocks/${friend.id}`);
    expect(apiGet).toHaveBeenCalledWith('/v1/contacts');
    expect(apiGet).toHaveBeenCalledWith('/v1/contacts/blocked');

    const state = useContactsStore.getState();
    expect(state.contacts.map((row) => row.user.id)).toEqual([friend.id]);
    expect(state.blocked).toEqual([]);
    expect(state.error).toBeNull();
  });

  it('returns both lists as they are, so an account that was never a contact stays out', async () => {
    useContactsStore.setState({ contacts: [], blocked: [block()] });

    apiDelete.mockResolvedValue({ unblocked: true });
    apiGet.mockImplementation((path: string) =>
      Promise.resolve(path === '/v1/contacts' ? { contacts: [] } : { blocked: [] }),
    );

    await useContactsStore.getState().unblock(friend.id);

    const state = useContactsStore.getState();
    expect(state.contacts).toEqual([]);
    expect(state.blocked).toEqual([]);
  });
});
