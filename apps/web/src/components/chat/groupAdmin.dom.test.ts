// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ConversationDTO, InviteDTO, InvitePreviewDTO } from '@voidlink/shared';

import { PeerPanel } from './PeerPanel';
import { JoinGroupScreen } from '../../screens/JoinGroupScreen';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';
import { api } from '../../lib/api';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const chatSocket = vi.hoisted(() => ({ connected: true, emit: vi.fn() }));

vi.mock('../../lib/socket', () => ({
  getChatSocket: () => chatSocket,
  getSignalingSocket: () => null,
  connectRealtime: vi.fn(),
  disconnectRealtime: vi.fn(),
}));

vi.mock('../../lib/api', () => ({
  ApiError: class ApiError extends Error {},
  api: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

const owner = {
  id: 'me',
  username: 'rune',
  displayName: 'Rune Kael',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
  role: 'OWNER' as const,
  joinedAt: '2026-12-01T10:00:00.000Z',
};
const admin = {
  id: 'sable',
  username: 'sable',
  displayName: 'Sable Orr',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
  role: 'ADMIN' as const,
  joinedAt: '2026-12-02T10:00:00.000Z',
};
const member = {
  id: 'ashka',
  username: 'ashka',
  displayName: 'Ashka Vorn',
  avatarUrl: null,
  presence: 'AWAY' as const,
  lastSeenAt: null,
  role: 'MEMBER' as const,
  joinedAt: '2026-12-03T10:00:00.000Z',
};

function groupConversation(overrides: Partial<ConversationDTO> = {}): ConversationDTO {
  return {
    id: 'g1',
    type: 'GROUP',
    title: 'Forge Crew',
    description: 'Keep the forge warm',
    avatarUrl: null,
    lastMessageAt: null,
    unreadCount: 0,
    myRole: 'OWNER',
    mutedUntil: null,
pinned: false,
    archived: false,
    saved: false,
    participants: [owner, admin, member],
    peer: null,
    lastMessage: null,
    ...overrides,
  };
}

const invite: InviteDTO = {
  id: 'inv1',
  code: 'abc123',
  maxUses: 5,
  uses: 0,
  expiresAt: '2026-12-20T10:00:00.000Z',
  revokedAt: null,
  active: true,
  createdAt: '2026-12-17T10:00:00.000Z',
};

function mockInviteList(invites: InviteDTO[] = []) {
  vi.mocked(api.get).mockImplementation(async (path: string) => {
    if (path.endsWith('/invites')) return { invites };
    return {};
  });
}

function PanelHarness({ conversationId }: { conversationId: string }) {
  const conversation = useChatStore((state) =>
    state.conversations.find((item) => item.id === conversationId),
  );
  return conversation ? React.createElement(PeerPanel, { conversation }) : null;
}

async function renderPanel(conversation: ConversationDTO) {
  useChatStore.setState({
    userId: 'me',
    conversations: [conversation],
    activeId: conversation.id,
    messages: {},
  });
  await act(async () => {
    render(React.createElement(PanelHarness, { conversationId: conversation.id }));
  });
}

describe('group admin panel', () => {
  beforeEach(() => {
    chatSocket.emit.mockReset();
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
    vi.mocked(api.patch).mockReset();
    vi.mocked(api.delete).mockReset();
    mockInviteList();
    useAuthStore.setState({
      user: {
        id: 'me',
        username: 'rune',
        displayName: 'Rune Kael',
        email: 'rune@voidlink.test',
        role: 'USER',
        avatarUrl: null,
      },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('shows role badges and hides admin controls from a plain member', async () => {
    const conversation = groupConversation({ myRole: 'MEMBER' });
    await renderPanel(conversation);

    const list = screen.getByRole('list', { name: 'Group members' });
    expect(within(list).getByText('Owner')).toBeTruthy();
    expect(within(list).getByText('Admin')).toBeTruthy();
    expect(within(list).getByText('Member')).toBeTruthy();

    expect(screen.queryByRole('button', { name: 'Save info' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Make admin' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create link' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Leave group' })).toBeTruthy();
    // A member does not load the private invite list.
    expect(api.get).not.toHaveBeenCalledWith('/v1/conversations/g1/invites');
  });

  it('saves group info and shows an error when the server refuses', async () => {
    const renamed = groupConversation({ title: 'New Name', description: 'New text' });
    vi.mocked(api.patch).mockResolvedValue({ conversation: renamed });
    await renderPanel(groupConversation());

    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: 'New Name' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'New text' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save info' }));
    });

    expect(api.patch).toHaveBeenCalledWith('/v1/conversations/g1', {
      title: 'New Name',
      description: 'New text',
    });
    expect(useChatStore.getState().conversations[0]?.title).toBe('New Name');

    cleanup();
    vi.mocked(api.patch).mockRejectedValue(new Error('Only group admins can change group info'));
    await renderPanel(groupConversation());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save info' }));
    });
    expect(screen.getByRole('alert').textContent).toBe(
      'Only group admins can change group info',
    );
  });

  it('lets the owner promote, demote and remove members, but not an admin remove an admin', async () => {
    const promoted = groupConversation({
      participants: [owner, admin, { ...member, role: 'ADMIN' }],
    });
    vi.mocked(api.patch).mockResolvedValue({ conversation: promoted });
    await renderPanel(groupConversation());

    const list = screen.getByRole('list', { name: 'Group members' });
    await act(async () => {
      fireEvent.click(within(list).getByRole('button', { name: 'Make admin' }));
    });
    expect(api.patch).toHaveBeenCalledWith('/v1/conversations/g1/members/ashka', {
      role: 'ADMIN',
    });

    cleanup();
    vi.mocked(api.delete).mockResolvedValue({
      conversation: groupConversation({ participants: [owner, admin] }),
    });
    await renderPanel(groupConversation());
    const rows = within(screen.getByRole('list', { name: 'Group members' }))
      .getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    // The owner row has no actions; the admin row can be demoted/removed by the owner.
    expect(within(rows[0]!).queryByRole('button', { name: 'Remove' })).toBeNull();
    fireEvent.click(within(rows[2]!).getByRole('button', { name: 'Remove' }));
    // Removal asks first; nothing is sent until the dialog is confirmed.
    expect(api.delete).not.toHaveBeenCalled();
    const confirmDialog = screen.getByRole('dialog');
    await act(async () => {
      fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Remove' }));
    });
    expect(api.delete).toHaveBeenCalledWith('/v1/conversations/g1/members/ashka');
    expect(
      useChatStore
        .getState()
        .conversations[0]?.participants.some((row) => row.id === 'ashka'),
    ).toBe(false);

    // As an admin, another admin has no Remove button, only a member does.
    cleanup();
    await renderPanel(groupConversation({ myRole: 'ADMIN' }));
    const adminRows = within(screen.getByRole('list', { name: 'Group members' }))
      .getAllByRole('listitem');
    expect(within(adminRows[1]!).queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(within(adminRows[2]!).getByRole('button', { name: 'Remove' })).toBeTruthy();
  });

  it('creates, lists and revokes invite links with expiry and use limit', async () => {
    vi.mocked(api.post).mockResolvedValue({ invite });
    vi.mocked(api.delete).mockResolvedValue({
      invite: {
        ...invite,
        revokedAt: '2026-12-17T11:00:00.000Z',
        active: false,
      },
    });
    await renderPanel(groupConversation());

    fireEvent.change(screen.getByLabelText('Invite expiry'), { target: { value: '24' } });
    fireEvent.change(screen.getByLabelText('Use limit'), { target: { value: '5' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    });

    expect(api.post).toHaveBeenCalledWith('/v1/conversations/g1/invites', {
      expiresInHours: 24,
      maxUses: 5,
    });
    expect(screen.getByText('/join/abc123')).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Invite links' })).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    });
    expect(api.delete).toHaveBeenCalledWith('/v1/conversations/invites/abc123');
    expect(screen.getByText(/Inactive/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Revoke' })).toBeNull();
  });

  it('mutes and leaves the group', async () => {
    const muted = groupConversation({ mutedUntil: '2026-12-17T12:00:00.000Z' });
    vi.mocked(api.patch).mockResolvedValue({ conversation: muted });
    vi.mocked(api.post).mockResolvedValue({ left: true });
    await renderPanel(groupConversation());

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Mute group' }));
    });
    expect(api.patch).toHaveBeenCalledWith('/v1/conversations/g1/mute', { duration: '1h' });
    expect(screen.getByRole('button', { name: 'Unmute' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Leave group' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm leave' }));
    });
    expect(api.post).toHaveBeenCalledWith('/v1/conversations/g1/leave', {});
    expect(useChatStore.getState().conversations).toHaveLength(0);
    expect(useChatStore.getState().activeId).toBeNull();
  });
});

describe('join group confirm screen', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
    useChatStore.setState({ userId: 'me', conversations: [], activeId: null, messages: {} });
  });

  afterEach(() => {
    cleanup();
  });

  const preview: InvitePreviewDTO = {
    code: 'abc123',
    state: 'VALID',
    conversation: {
      title: 'Forge Crew',
      description: 'Keep the forge warm',
      avatarUrl: null,
      memberCount: 4,
    },
  };

  it('shows the group and joins only after the button is pressed', async () => {
    vi.mocked(api.get).mockResolvedValue({ preview });
    const joined = groupConversation({ myRole: 'MEMBER' });
    vi.mocked(api.post).mockResolvedValue({ conversation: joined });
    const onJoined = vi.fn();
    const onCancel = vi.fn();

    await act(async () => {
      render(
        React.createElement(JoinGroupScreen, { code: 'abc123', onJoined, onCancel }),
      );
    });

    expect(screen.getByText('Forge Crew')).toBeTruthy();
    expect(screen.getByText('4 members')).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Join group' }));
    });
    expect(api.post).toHaveBeenCalledWith('/v1/invites/abc123/join', {});
    expect(onJoined).toHaveBeenCalledWith(joined);
  });

  it('shows a blocked link without a Join button and reports a failed join', async () => {
    vi.mocked(api.get).mockResolvedValue({
      preview: { ...preview, state: 'BLOCKED' },
    });
    await act(async () => {
      render(
        React.createElement(JoinGroupScreen, {
          code: 'abc123',
          onJoined: vi.fn(),
          onCancel: vi.fn(),
        }),
      );
    });
    expect(screen.getByRole('status').textContent).toBe('You cannot join this group.');
    expect(screen.queryByRole('button', { name: 'Join group' })).toBeNull();

    cleanup();
    vi.mocked(api.get).mockResolvedValue({ preview });
    vi.mocked(api.post).mockRejectedValue(new Error('This invite link has expired'));
    await act(async () => {
      render(
        React.createElement(JoinGroupScreen, {
          code: 'abc123',
          onJoined: vi.fn(),
          onCancel: vi.fn(),
        }),
      );
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Join group' }));
    });
    expect(screen.getByRole('alert').textContent).toBe('This invite link has expired');
  });
});
