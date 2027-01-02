// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
pinned: false,
    archived: false,
    saved: false,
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
    mimeType:
      kind === 'IMAGE'
        ? 'image/jpeg'
        : kind === 'VIDEO'
          ? 'video/mp4'
          : kind === 'FILE'
            ? 'application/pdf'
            : 'audio/webm',
    sizeBytes: 1024,
    width: kind === 'VOICE' || kind === 'FILE' ? null : 640,
    height: kind === 'VOICE' || kind === 'FILE' ? null : 480,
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

function mockMedia(
  media: ConversationMediaItemDTO[],
  page: { hasMore?: boolean; nextCursor?: string | null } = {},
) {
  vi.mocked(api.get).mockImplementation(async (path: string) => {
    if (path === '/v1/conversations/d1/media') {
      return { media, hasMore: page.hasMore ?? false, nextCursor: page.nextCursor ?? null };
    }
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
    vi.mocked(api.post).mockReset();
    mockMedia([]);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows an empty state without the old phase text', async () => {
    await renderPanel();

    expect(
      screen.getByText(
        /Photos, videos, voice notes, files and view-once media from this chat appear here/,
      ),
    ).toBeTruthy();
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

  it('lists file attachments beside photos, voice notes and view-once media and opens them with a fresh URL', async () => {
    mockMedia([
      mediaItem('file1', 'FILE'),
      mediaItem('voice1', 'VOICE'),
      mediaItem('once1', 'IMAGE', { viewOnce: true, url: null, thumbnailUrl: null }),
      mediaItem('photo1', 'IMAGE'),
    ]);
    const target = { opener: null, location: { replace: vi.fn() } };
    vi.stubGlobal('open', vi.fn(() => target));
    await renderPanel();

    const grid = screen.getByRole('list', { name: 'Shared photos and videos' });
    expect(within(grid).getAllByRole('listitem')).toHaveLength(2);
    expect(within(grid).getByRole('button', { name: 'Open view-once media' })).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Shared voice notes' })).toBeTruthy();

    const files = screen.getByRole('list', { name: 'Shared files' });
    const link = within(files).getByRole('link', {
      name: 'Open shared application/pdf file',
    });
    expect(within(link).getByText('Shared file')).toBeTruthy();
    expect(link.getAttribute('href')).toBe('/v1/media/file1?variant=full&token=old');

    await act(async () => {
      fireEvent.click(link);
    });
    await waitFor(() =>
      expect(target.location.replace).toHaveBeenCalledWith(
        '/v1/media/file1?variant=full&token=fresh',
      ),
    );
    expect(api.get).toHaveBeenCalledWith('/v1/attachments/file1/url');
  });

  it('shows an error with a retry when the media request fails', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('offline'));
    await renderPanel();

    expect(screen.getByText(/Shared media could not load/)).toBeTruthy();
    mockMedia([mediaItem('photo1', 'IMAGE')]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });
    expect(screen.getByRole('list', { name: 'Shared photos and videos' })).toBeTruthy();
  });

  it('loads older pages with the cursor, retries a failed older page and appends without duplicates', async () => {
    const newest = [mediaItem('photo60', 'IMAGE'), mediaItem('photo59', 'IMAGE')];
    const older = [
      mediaItem('voice1', 'VOICE'),
      mediaItem('once1', 'IMAGE', { viewOnce: true, url: null, thumbnailUrl: null }),
    ];
    let olderAttempts = 0;
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === '/v1/conversations/d1/media') {
        return { media: newest, hasMore: true, nextCursor: 'older-page-token' };
      }
      if (path === '/v1/conversations/d1/media?cursor=older-page-token') {
        olderAttempts += 1;
        if (olderAttempts === 1) throw new Error('offline');
        return { media: older, hasMore: false, nextCursor: null };
      }
      return {};
    });
    await renderPanel();

    const grid = screen.getByRole('list', { name: 'Shared photos and videos' });
    expect(within(grid).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByRole('list', { name: 'Shared voice notes' })).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Load older media' }));
    });
    expect(olderAttempts).toBe(1);
    expect(screen.getByText(/Older media could not load/)).toBeTruthy();
    expect(within(grid).getAllByRole('listitem')).toHaveLength(2);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry older media' }));
    });
    expect(api.get).toHaveBeenCalledWith('/v1/conversations/d1/media?cursor=older-page-token');
    expect(within(grid).getAllByRole('listitem')).toHaveLength(3);
    expect(within(grid).getByRole('button', { name: 'Open view-once media' })).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Shared voice notes' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /older media/i })).toBeNull();
  });

  it('opens an unopened view-once item through the burn endpoint and marks it opened', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    mockMedia([
      mediaItem('once1', 'IMAGE', { viewOnce: true, url: null, thumbnailUrl: null }),
    ]);
    vi.mocked(api.post).mockResolvedValue({
      url: '/v1/media/once1?variant=full&token=burn',
      expiresAt: '2026-12-18T10:05:00.000Z',
    });
    await renderPanel();

    const grid = screen.getByRole('list', { name: 'Shared photos and videos' });
    expect(within(grid).getByText('view once')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();

    await act(async () => {
      fireEvent.click(within(grid).getByRole('button', { name: 'Open view-once media' }));
    });
    expect(api.post).toHaveBeenCalledWith('/v1/attachments/once1/view');
    expect(api.get).not.toHaveBeenCalledWith('/v1/attachments/once1/url');

    const dialog = screen.getByRole('dialog', { name: 'Media viewer' });
    expect(within(dialog).getByText(/view once/)).toBeTruthy();
    expect(within(dialog).getByRole('img', { name: 'Shared media' }).getAttribute('src')).toBe(
      '/v1/media/once1?variant=full&token=burn',
    );

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Close media' }));
    });
    await waitFor(() =>
      expect(within(grid).getByRole('button', { name: 'View-once media already opened' })).toBeTruthy(),
    );
    expect(
      within(grid).getByRole('button', { name: 'View-once media already opened' }).hasAttribute('disabled'),
    ).toBe(true);
  });
});
