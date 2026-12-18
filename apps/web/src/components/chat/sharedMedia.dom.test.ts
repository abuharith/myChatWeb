// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ConversationDTO, ConversationMediaItemDTO } from '@voidlink/shared';

import { PeerPanel } from './PeerPanel';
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

const me = {
  id: 'me',
  username: 'rune',
  displayName: 'Rune Kael',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
  role: 'MEMBER' as const,
  joinedAt: '2026-12-01T10:00:00.000Z',
};
const peer = {
  id: 'peer',
  username: 'ashka',
  displayName: 'Ashka Vorn',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
  role: 'MEMBER' as const,
  joinedAt: '2026-12-02T10:00:00.000Z',
};

function directConversation(): ConversationDTO {
  return {
    id: 'd1',
    type: 'DIRECT',
    title: null,
    description: null,
    avatarUrl: null,
    lastMessageAt: '2026-12-18T10:00:00.000Z',
    unreadCount: 0,
    myRole: 'MEMBER',
    mutedUntil: null,
    participants: [me, peer],
    peer,
    lastMessage: null,
  };
}

function mediaItem(
  id: string,
  kind: ConversationMediaItemDTO['kind'],
  overrides: Partial<ConversationMediaItemDTO> = {},
): ConversationMediaItemDTO {
  return {
    id,
    messageId: `m-${id}`,
    kind,
    mimeType: kind === 'IMAGE' ? 'image/jpeg' : kind === 'VIDEO' ? 'video/mp4' : 'audio/webm',
    sizeBytes: 1024,
    width: kind === 'VOICE' ? null : 640,
    height: kind === 'VOICE' ? null : 480,
    durationMs: kind === 'VOICE' ? 4000 : null,
    blurhash: null,
    waveform: kind === 'VOICE' ? [0.2, 0.8, 0.4] : null,
    url: `/v1/media/${id}?variant=full&token=old`,
    thumbnailUrl: kind === 'IMAGE' ? `/v1/media/${id}?variant=thumb&token=old` : null,
    viewOnce: false,
    openedAt: null,
    createdAt: '2026-12-18T10:00:00.000Z',
    ...overrides,
  };
}

function mockMedia(media: ConversationMediaItemDTO[]) {
  vi.mocked(api.get).mockImplementation(async (path: string) => {
    if (path === '/v1/conversations/d1/media') return { media };
    if (path.startsWith('/v1/attachments/')) {
      const id = path.split('/')[3] ?? 'x';
      return {
        url: `/v1/media/${id}?variant=full&token=fresh`,
        thumbnailUrl: `/v1/media/${id}?variant=thumb&token=fresh`,
        expiresAt: '2026-12-19T10:00:00.000Z',
      };
    }
    return {};
  });
}

async function renderPanel() {
  const conversation = directConversation();
  useChatStore.setState({
    userId: 'me',
    conversations: [conversation],
    activeId: conversation.id,
    messages: {},
  });
  function Harness() {
    const current = useChatStore((state) =>
      state.conversations.find((item) => item.id === conversation.id),
    );
    return current ? React.createElement(PeerPanel, { conversation: current }) : null;
  }
  await act(async () => {
    render(React.createElement(Harness));
  });
}

describe('shared media panel', () => {
  beforeEach(() => {
    chatSocket.emit.mockReset();
    vi.mocked(api.get).mockReset();
    mockMedia([]);
  });

  afterEach(() => {
    cleanup();
  });

  it('shows an empty state without the old phase text', async () => {
    await renderPanel();

    expect(screen.getByText('Photos, videos and voice notes from this chat appear here.')).toBeTruthy();
    expect(screen.queryByText(/Phase 4/)).toBeNull();
    expect(screen.queryByRole('list', { name: 'Shared photos and videos' })).toBeNull();
  });

  it('renders photos, videos and voice notes and opens a photo in the lightbox', async () => {
    mockMedia([
      mediaItem('voice1', 'VOICE'),
      mediaItem('video1', 'VIDEO'),
      mediaItem('photo1', 'IMAGE'),
    ]);
    await renderPanel();

    const grid = screen.getByRole('list', { name: 'Shared photos and videos' });
    expect(within(grid).getAllByRole('listitem')).toHaveLength(2);
    expect(within(grid).getByRole('button', { name: 'Open photo' })).toBeTruthy();
    expect(within(grid).getByRole('button', { name: 'Play video' })).toBeTruthy();

    const voices = screen.getByRole('list', { name: 'Shared voice notes' });
    expect(within(voices).getByRole('button', { name: 'Play voice message' })).toBeTruthy();

    await act(async () => {
      fireEvent.click(within(grid).getByRole('button', { name: 'Open photo' }));
    });

    const dialog = screen.getByRole('dialog', { name: 'Media viewer' });
    const image = within(dialog).getByRole('img', { name: 'Shared media' });
    // The tile never fired onLoad in jsdom, so opening re-signed the URL first.
    expect(image.getAttribute('src')).toBe('/v1/media/photo1?variant=full&token=fresh');
    expect(api.get).toHaveBeenCalledWith('/v1/attachments/photo1/url');

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close media' }));
    });
    expect(screen.queryByRole('dialog', { name: 'Media viewer' })).toBeNull();
  });

  it('shows an error with a retry when the media request fails', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('offline'));
    await renderPanel();

    expect(screen.getByText('Could not load shared media.')).toBeTruthy();
    mockMedia([mediaItem('photo1', 'IMAGE')]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });
    expect(screen.getByRole('list', { name: 'Shared photos and videos' })).toBeTruthy();
  });
});
