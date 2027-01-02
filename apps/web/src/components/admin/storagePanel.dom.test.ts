// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type {
  AdminStatsDTO,
  AdminStorageDTO,
  HostHealthDTO,
  OldMediaCleanupResultDTO,
  OldMediaPreviewDTO,
} from '@voidlink/shared';

const apiGet = vi.hoisted(() => vi.fn());
const apiPost = vi.hoisted(() => vi.fn());

vi.mock('../../lib/api', () => ({
  api: { get: apiGet, post: apiPost, patch: vi.fn(), delete: vi.fn() },
  ApiError: class ApiError extends Error {},
}));

import { StoragePanel } from './StoragePanel';
import { AdminScreen } from '../../screens/AdminScreen';
import { useAdminStore } from '../../store/admin';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function stats(): AdminStatsDTO {
  return {
    totalUsers: 4,
    openReports: 0,
    messagesPerDay: [],
    callsPerDay: [],
  };
}

function health(): HostHealthDTO {
  return {
    status: 'ok',
    checkedAt: '2027-01-02T11:00:00.000Z',
    api: { ok: true, uptimeSeconds: 7200 },
    database: { ok: true, latencyMs: 4 },
    storage: { ok: true, latencyMs: 12 },
    livekit: { configured: false, ok: null, latencyMs: null },
    coturn: { configured: false, ok: null, latencyMs: null },
    disk: {
      ok: true,
      path: '/',
      totalBytes: 100 * 1024 ** 3,
      usedBytes: 50 * 1024 ** 3,
      freeBytes: 50 * 1024 ** 3,
      usedPercent: 50,
      warnAtPercent: 85,
    },
    backup: {
      ok: true,
      dir: '/app/backups',
      newestAt: '2027-01-02T03:15:00.000Z',
      ageHours: 8,
      maxAgeHours: 48,
    },
  };
}

function storage(overrides: Partial<AdminStorageDTO> = {}): AdminStorageDTO {
  return {
    total: { attachments: 17, bytes: 2 * 1024 ** 3 },
    users: [
      {
        userId: 'u1',
        username: 'ashka',
        displayName: 'Ashka Vorn',
        fileCount: 12,
        bytes: 1536 * 1024 ** 2,
      },
      {
        userId: 'u2',
        username: 'rune',
        displayName: 'Rune Kael',
        fileCount: 5,
        bytes: 512 * 1024 ** 2,
      },
    ],
    largest: [
      {
        id: 'a1',
        kind: 'VIDEO',
        mimeType: 'video/mp4',
        sizeBytes: 900 * 1024 ** 2,
        createdAt: '2026-12-20T10:00:00.000Z',
        viewOnce: false,
        owner: { id: 'u1', username: 'ashka', displayName: 'Ashka Vorn' },
      },
      {
        id: 'a2',
        kind: 'IMAGE',
        mimeType: 'image/jpeg',
        sizeBytes: 12 * 1024 ** 2,
        createdAt: '2026-12-21T10:00:00.000Z',
        viewOnce: true,
        owner: null,
      },
    ],
    disk: {
      ok: true,
      path: '/',
      totalBytes: 100 * 1024 ** 3,
      usedBytes: 50 * 1024 ** 3,
      freeBytes: 50 * 1024 ** 3,
      usedPercent: 50,
      warnAtPercent: 85,
    },
    generatedAt: '2027-01-02T11:00:00.000Z',
    ...overrides,
  };
}

function preview(overrides: Partial<OldMediaPreviewDTO> = {}): OldMediaPreviewDTO {
  return {
    olderThanDays: 30,
    cutoff: '2026-12-03T11:00:00.000Z',
    attachments: 6,
    bytes: 640 * 1024 ** 2,
    ...overrides,
  };
}

function routes(options: { storage?: AdminStorageDTO | null; storageFail?: boolean } = {}) {
  apiGet.mockImplementation((path: string) => {
    if (path === '/v1/admin/stats') return Promise.resolve({ stats: stats() });
    if (path === '/v1/admin/health') return Promise.resolve({ health: health() });
    if (path === '/v1/admin/signup-invites') return Promise.resolve({ invites: [] });
    if (path.startsWith('/v1/admin/reports')) return Promise.resolve({ reports: [] });
    if (path === '/v1/admin/storage') {
      if (options.storageFail) return Promise.reject(new Error('down'));
      return Promise.resolve({ storage: options.storage ?? storage() });
    }
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}

describe('admin storage panel', () => {
  beforeEach(() => {
    useAdminStore.getState().reset();
    apiGet.mockReset();
    apiPost.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('shows totals, top accounts, largest files and disk use on the admin screen', async () => {
    routes();
    render(React.createElement(AdminScreen));

    await waitFor(() => expect(screen.getByText('Top accounts by media size')).toBeTruthy());
    expect(screen.getByText('Chat media in storage')).toBeTruthy();
    expect(screen.getByText('2.0 GB')).toBeTruthy();
    expect(screen.getByText(/17 files/)).toBeTruthy();
    // The health card also shows disk use, so more than one row can match.
    expect(screen.getAllByText(/50% used/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/50 GB free of 100 GB/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/warn at 85%/).length).toBeGreaterThanOrEqual(1);

    const accounts = screen.getByLabelText('Storage by account');
    expect(within(accounts).getByText(/@ashka/)).toBeTruthy();
    expect(within(accounts).getByText(/1\.5 GB/)).toBeTruthy();
    expect(within(accounts).getByText(/12 files/)).toBeTruthy();

    const files = screen.getByLabelText('Largest files');
    expect(within(files).getByText(/Video/)).toBeTruthy();
    expect(within(files).getByText(/@ashka/)).toBeTruthy();
    expect(within(files).getByText('900 MB')).toBeTruthy();
    expect(within(files).getByText(/Unknown account/)).toBeTruthy();
    expect(within(files).getByText(/view once/)).toBeTruthy();

    expect(screen.queryByText(/Disk is/)).toBeNull();
  });

  it('shows a warning banner at 85% disk or more', async () => {
    routes({
      storage: storage({
        disk: {
          ok: false,
          path: '/',
          totalBytes: 100 * 1024 ** 3,
          usedBytes: 92 * 1024 ** 3,
          freeBytes: 8 * 1024 ** 3,
          usedPercent: 92,
          warnAtPercent: 85,
        },
      }),
    });
    render(React.createElement(AdminScreen));

    const banner = await screen.findByText(/Disk is 92% full/);
    expect(banner.textContent).toContain('8.0 GB free of 100 GB');
    expect(banner.textContent).toContain('Delete old media below');
    expect(screen.getByText(/92% used/)).toBeTruthy();
  });

  it('says when free disk space cannot be read', async () => {
    routes({ storage: storage({ disk: null }) });
    await useAdminStore.getState().load();
    render(React.createElement(StoragePanel));
    expect(screen.getByText('Free disk space is not available on this server.')).toBeTruthy();
    expect(screen.queryByText(/Disk is/)).toBeNull();
  });

  it('counts old media first, then deletes only after a confirm', async () => {
    routes();
    apiPost.mockImplementation((path: string, body: { olderThanDays: number; confirm?: true }) => {
      if (path === '/v1/admin/storage/cleanup/preview') {
        return Promise.resolve({ preview: preview({ olderThanDays: body.olderThanDays }) });
      }
      if (path === '/v1/admin/storage/cleanup') {
        const result: OldMediaCleanupResultDTO = {
          olderThanDays: body.olderThanDays,
          cutoff: '2026-12-03T11:00:00.000Z',
          removed: 6,
          bytes: body.olderThanDays === 45 ? 0 : 640 * 1024 ** 2,
          failures: 0,
          remaining: 0,
        };
        return Promise.resolve({ result });
      }
      return Promise.reject(new Error(`unexpected ${path}`));
    });

    await useAdminStore.getState().load();
    render(React.createElement(StoragePanel));
    expect(screen.getByText('Chat media in storage')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Older than (days)'), { target: { value: '45' } });
    fireEvent.click(screen.getByRole('button', { name: 'Count old media' }));

    await waitFor(() =>
      expect(apiPost).toHaveBeenCalledWith('/v1/admin/storage/cleanup/preview', {
        olderThanDays: 45,
      }),
    );
    expect(await screen.findByText(/6 files/)).toBeTruthy();
    expect(screen.getByText(/640 MB/)).toBeTruthy();
    // Nothing is deleted by the preview.
    expect(apiPost).not.toHaveBeenCalledWith('/v1/admin/storage/cleanup', expect.anything());

    fireEvent.click(screen.getByRole('button', { name: 'Delete old media' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete old media?' });
    expect(dialog.textContent).toContain('6 files');
    expect(dialog.textContent).toContain('640 MB');
    expect(dialog.textContent).toContain('45 days');
    expect(dialog.textContent).toContain('cannot be undone');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete media' }));

    await waitFor(() =>
      expect(apiPost).toHaveBeenCalledWith('/v1/admin/storage/cleanup', {
        olderThanDays: 45,
        confirm: true,
      }),
    );
    expect(await screen.findByText(/Removed 6 files/)).toBeTruthy();
    expect(screen.getByText(/640 MB/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The panel reloads the storage report after a cleanup.
    await waitFor(() =>
      expect(
        apiGet.mock.calls.filter(([path]) => path === '/v1/admin/storage'),
      ).toHaveLength(2),
    );
  });

  it('shows zero as a plain message and offers no delete button', async () => {
    routes();
    apiPost.mockResolvedValue({
      preview: preview({ attachments: 0, bytes: 0, olderThanDays: 30 }),
    });
    await useAdminStore.getState().load();
    render(React.createElement(StoragePanel));
    expect(screen.getByText('Chat media in storage')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Count old media' }));
    expect(await screen.findByText('No media is older than 30 days.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete old media' })).toBeNull();
  });

  it('reports failures and remaining files after a cleanup', async () => {
    routes();
    apiPost.mockImplementation((path: string) => {
      if (path === '/v1/admin/storage/cleanup/preview') {
        return Promise.resolve({ preview: preview() });
      }
      return Promise.resolve({
        result: { olderThanDays: 30, cutoff: '2026-12-03T11:00:00.000Z', removed: 4, bytes: 100, failures: 1, remaining: 7 },
      });
    });
    await useAdminStore.getState().load();
    render(React.createElement(StoragePanel));
    expect(screen.getByText('Chat media in storage')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Count old media' }));
    await screen.findByText(/6 files/);
    fireEvent.click(screen.getByRole('button', { name: 'Delete old media' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete media' }),
    );

    const status = await screen.findByText(/Removed 4 files/);
    expect(status.textContent).toContain('1 could not be removed');
    expect(status.textContent).toContain('7 old files remain');
  });

  it('shows an error with a retry when the storage report fails, and the rest of the screen still works', async () => {
    routes({ storageFail: true });
    render(React.createElement(AdminScreen));

    expect(await screen.findByText('Could not load storage use')).toBeTruthy();
    expect(screen.getByText('No open reports.')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('All systems normal')).toBeTruthy());

    routes();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText('Chat media in storage')).toBeTruthy());
  });

  it('clears a stale preview when the number of days changes', async () => {
    routes();
    apiPost.mockResolvedValue({ preview: preview() });
    await useAdminStore.getState().load();
    render(React.createElement(StoragePanel));
    expect(screen.getByText('Chat media in storage')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Count old media' }));
    await screen.findByRole('button', { name: 'Delete old media' });

    fireEvent.change(screen.getByLabelText('Older than (days)'), { target: { value: '7' } });
    expect(screen.queryByRole('button', { name: 'Delete old media' })).toBeNull();
  });
});
