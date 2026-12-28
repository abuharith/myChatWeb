// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { GalleryMediaItemDTO } from '@voidlink/shared';

vi.mock('../lib/socket', () => ({
  getChatSocket: () => null,
  getSignalingSocket: () => null,
  connectRealtime: vi.fn(),
  disconnectRealtime: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  ApiError: class ApiError extends Error {},
  api: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

import { MediaGalleryScreen } from './MediaGalleryScreen';
import { api } from '../lib/api';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function galleryItem(
  id: string,
  kind: GalleryMediaItemDTO['kind'],
  overrides: Partial<GalleryMediaItemDTO> = {},
): GalleryMediaItemDTO {
  return {
    id,
    messageId: `m-${id}`,
    conversationId: 'd1',
    conversationName: 'Ashka Vorn',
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
    width: kind === 'IMAGE' || kind === 'VIDEO' ? 640 : null,
    height: kind === 'IMAGE' || kind === 'VIDEO' ? 480 : null,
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

async function renderGallery(onOpenConversation = vi.fn()) {
  await act(async () => {
    render(React.createElement(MediaGalleryScreen, { onOpenConversation }));
  });
  return onOpenConversation;
}

describe('media gallery screen', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows photos, voice notes, files and view-once media from more than one chat', async () => {
    vi.mocked(api.get).mockResolvedValue({
      media: [
        galleryItem('photo1', 'IMAGE'),
        galleryItem('once1', 'IMAGE', {
          conversationId: 'g1',
          conversationName: 'The ward',
          viewOnce: true,
          url: null,
          thumbnailUrl: null,
        }),
        galleryItem('voice1', 'VOICE', {
          conversationId: 'g1',
          conversationName: 'The ward',
        }),
        galleryItem('file1', 'FILE'),
      ],
      hasMore: false,
      nextCursor: null,
    });
    const onOpenConversation = await renderGallery();

    expect(screen.getByRole('heading', { name: 'Media' })).toBeTruthy();
    expect(screen.getByText('Shared across your chats.')).toBeTruthy();
    expect(screen.queryByText(/look in the Shared media panel/)).toBeNull();

    const grid = screen.getByRole('list', { name: 'Shared photos and videos' });
    expect(within(grid).getAllByRole('listitem')).toHaveLength(2);
    expect(within(grid).getByRole('button', { name: 'Open photo' })).toBeTruthy();
    expect(within(grid).getByRole('button', { name: 'Open view-once media' })).toBeTruthy();
    expect(within(grid).getByRole('button', { name: 'Open chat Ashka Vorn' })).toBeTruthy();
    expect(within(grid).getByRole('button', { name: 'Open chat The ward' })).toBeTruthy();

    const voices = screen.getByRole('list', { name: 'Shared voice notes' });
    expect(within(voices).getByRole('button', { name: 'Play voice message' })).toBeTruthy();
    expect(within(voices).getByRole('button', { name: 'Open chat The ward' })).toBeTruthy();

    const files = screen.getByRole('list', { name: 'Shared files' });
    const link = within(files).getByRole('link', { name: 'Open shared application/pdf file' });
    expect(link.getAttribute('href')).toBe('/v1/media/file1?variant=full&token=old');
    expect(within(files).getByText('Shared file')).toBeTruthy();

    fireEvent.click(within(grid).getByRole('button', { name: 'Open chat Ashka Vorn' }));
    expect(onOpenConversation).toHaveBeenCalledWith('d1');
    fireEvent.click(within(voices).getByRole('button', { name: 'Open chat The ward' }));
    expect(onOpenConversation).toHaveBeenCalledWith('g1');
  });

  it('loads older gallery pages, retries a failed page and avoids duplicates', async () => {
    const photo = galleryItem('photo1', 'IMAGE');
    const voice = galleryItem('voice1', 'VOICE');
    const olderFile = galleryItem('file1', 'FILE', {
      conversationId: 'g1',
      conversationName: 'The ward',
      createdAt: '2026-12-17T10:00:00.000Z',
    });
    let olderAttempts = 0;
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === '/v1/media/gallery') {
        return { media: [photo, voice], hasMore: true, nextCursor: 'older-gallery' };
      }
      if (path === '/v1/media/gallery?cursor=older-gallery') {
        olderAttempts += 1;
        if (olderAttempts === 1) throw new Error('offline');
        return { media: [olderFile, photo], hasMore: false, nextCursor: null };
      }
      return {};
    });
    await renderGallery();

    expect(screen.queryByRole('list', { name: 'Shared files' })).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Load older media' }));
    });
    expect(olderAttempts).toBe(1);
    expect(screen.getByText(/Older media could not load/)).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Shared files' })).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry older media' }));
    });
    expect(api.get).toHaveBeenCalledWith('/v1/media/gallery?cursor=older-gallery');
    const files = screen.getByRole('list', { name: 'Shared files' });
    expect(within(files).getAllByRole('listitem')).toHaveLength(1);
    expect(within(files).getByRole('button', { name: 'Open chat The ward' })).toBeTruthy();
    const grid = screen.getByRole('list', { name: 'Shared photos and videos' });
    expect(within(grid).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /older media/i })).toBeNull();
  });

  it('shows an empty state and recovers from a failed first load', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('offline'));
    await renderGallery();

    expect(screen.getByText(/Media could not load/)).toBeTruthy();
    vi.mocked(api.get).mockResolvedValue({ media: [], hasMore: false, nextCursor: null });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });

    expect(
      screen.getByText(/Photos, videos, voice notes, files and view-once media from your chats appear here/),
    ).toBeTruthy();
  });

  it('opens a view-once gallery item through the burn endpoint and marks it opened', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    vi.mocked(api.get).mockResolvedValue({
      media: [
        galleryItem('once1', 'IMAGE', {
          conversationId: 'g1',
          conversationName: 'The ward',
          viewOnce: true,
          url: null,
          thumbnailUrl: null,
        }),
      ],
      hasMore: false,
      nextCursor: null,
    });
    vi.mocked(api.post).mockResolvedValue({
      url: '/v1/media/once1?variant=full&token=burn',
      expiresAt: '2026-12-18T10:05:00.000Z',
    });
    await renderGallery();

    const grid = screen.getByRole('list', { name: 'Shared photos and videos' });
    await act(async () => {
      fireEvent.click(within(grid).getByRole('button', { name: 'Open view-once media' }));
    });
    expect(api.post).toHaveBeenCalledWith('/v1/attachments/once1/view');
    expect(api.get).not.toHaveBeenCalledWith('/v1/attachments/once1/url');

    const dialog = screen.getByRole('dialog', { name: 'Media viewer' });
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
    expect(within(grid).getByRole('button', { name: 'Open chat The ward' })).toBeTruthy();
  });
});
