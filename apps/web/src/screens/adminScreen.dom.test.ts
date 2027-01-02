// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type {
  AdminReportDTO,
  AdminStatsDTO,
  AdminStorageDTO,
  AdminUserDTO,
  HostHealthDTO,
  SignupInviteDTO,
} from '@voidlink/shared';

const apiGet = vi.hoisted(() => vi.fn());
const apiPost = vi.hoisted(() => vi.fn());

vi.mock('../lib/api', () => ({
  api: { get: apiGet, post: apiPost, patch: vi.fn(), delete: vi.fn() },
  ApiError: class ApiError extends Error {},
}));

import { AdminScreen } from './AdminScreen';
import { useAdminStore } from '../store/admin';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const person = {
  id: 'u1',
  username: 'rune',
  displayName: 'Rune Kael',
  avatarUrl: null,
  presence: 'ONLINE' as const,
  lastSeenAt: null,
};

function report(overrides: Partial<AdminReportDTO> = {}): AdminReportDTO {
  return {
    id: 'r1',
    status: 'OPEN',
    category: 'SPAM',
    details: 'Sent repeated ads',
    createdAt: '2026-12-14T10:00:00.000Z',
    reporter: { ...person, id: 'u2', username: 'ashka', displayName: 'Ashka Vorn' },
    targetUser: { ...person, id: 'u3', username: 'sable', displayName: 'Sable Orr' },
    targetMessage: {
      id: 'm1',
      conversationId: 'c1',
      body: 'Buy my token',
      createdAt: '2026-12-14T09:00:00.000Z',
      sender: { ...person, id: 'u3', username: 'sable', displayName: 'Sable Orr' },
    },
    handledBy: null,
    handledAt: null,
    resolutionNote: null,
    ...overrides,
  };
}

function stats(): AdminStatsDTO {
  return {
    totalUsers: 12,
    openReports: 1,
    messagesPerDay: [
      { day: '2026-12-08', count: 1 },
      { day: '2026-12-09', count: 2 },
      { day: '2026-12-10', count: 0 },
      { day: '2026-12-11', count: 3 },
      { day: '2026-12-12', count: 0 },
      { day: '2026-12-13', count: 4 },
      { day: '2026-12-14', count: 5 },
    ],
    callsPerDay: [
      { day: '2026-12-08', count: 0 },
      { day: '2026-12-09', count: 0 },
      { day: '2026-12-10', count: 1 },
      { day: '2026-12-11', count: 0 },
      { day: '2026-12-12', count: 0 },
      { day: '2026-12-13', count: 1 },
      { day: '2026-12-14', count: 2 },
    ],
  };
}

function health(overrides: Partial<HostHealthDTO> = {}): HostHealthDTO {
  return {
    status: 'ok',
    checkedAt: '2026-12-27T11:00:00.000Z',
    api: { ok: true, uptimeSeconds: 7200 },
    database: { ok: true, latencyMs: 4 },
    storage: { ok: true, latencyMs: 12 },
    livekit: { configured: true, ok: true, latencyMs: 8 },
    coturn: { configured: true, ok: true, latencyMs: 3 },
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
      newestAt: '2026-12-27T03:15:00.000Z',
      ageHours: 8,
      maxAgeHours: 48,
    },
    ...overrides,
  };
}

function storageFixture(): AdminStorageDTO {
  return {
    total: { attachments: 17, bytes: 2 * 1024 ** 3 },
    users: [],
    largest: [],
    disk: {
      ok: true,
      path: '/',
      totalBytes: 100 * 1024 ** 3,
      usedBytes: 50 * 1024 ** 3,
      freeBytes: 50 * 1024 ** 3,
      usedPercent: 50,
      warnAtPercent: 85,
    },
    generatedAt: '2026-12-27T11:00:00.000Z',
  };
}

function lookup(): AdminUserDTO {
  return {
    user: { ...person, username: 'sable', role: 'USER', bannedAt: '2026-12-14T11:00:00.000Z', banReason: 'Repeated abuse', createdAt: '2026-11-01T00:00:00.000Z' },
    reports: [report({ status: 'RESOLVED' })],
    actions: [
      {
        id: 'a1',
        action: 'BAN',
        reason: 'Repeated abuse',
        createdAt: '2026-12-14T11:00:00.000Z',
        actor: { id: 'u1', username: 'rune', displayName: 'Rune Kael' },
      },
    ],
  };
}

function inviteItem(overrides: Partial<SignupInviteDTO> = {}): SignupInviteDTO {
  return {
    id: 'i1',
    code: 'ABCDEFGHIJKLMNOP',
    maxUses: 1,
    uses: 0,
    expiresAt: '2027-01-07T12:00:00.000Z',
    revokedAt: null,
    state: 'VALID',
    createdAt: '2026-12-31T12:00:00.000Z',
    createdBy: { id: 'u1', username: 'rune' },
    ...overrides,
  };
}

function routes(
  options: {
    reports?: AdminReportDTO[];
    fail?: boolean;
    health?: HostHealthDTO;
    invites?: SignupInviteDTO[];
  } = {},
) {
  apiGet.mockImplementation((path: string) => {
    if (options.fail) return Promise.reject(new Error('down'));
    if (path === '/v1/admin/stats') return Promise.resolve({ stats: stats() });
    if (path === '/v1/admin/health') {
      return Promise.resolve({ health: options.health ?? health() });
    }
    if (path === '/v1/admin/signup-invites') {
      return Promise.resolve({ invites: options.invites ?? [] });
    }
    if (path === '/v1/admin/storage') {
      return Promise.resolve({ storage: storageFixture() });
    }
    if (path.startsWith('/v1/admin/reports')) {
      return Promise.resolve({ reports: options.reports ?? [] });
    }
    if (path.startsWith('/v1/admin/users/')) return Promise.resolve({ lookup: lookup() });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}

describe('admin screen', () => {
  beforeEach(() => {
    useAdminStore.getState().reset();
    apiGet.mockReset();
    apiPost.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders the queue and stats, and dismisses a report after a confirm', async () => {
    routes({ reports: [report()] });
    apiPost.mockResolvedValue({ report: report({ status: 'DISMISSED' }) });

    render(React.createElement(AdminScreen));

    await waitFor(() => expect(screen.getByText(/reported by @ashka/)).toBeTruthy());
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByText('Spam')).toBeTruthy();
    expect(screen.getByText('“Sent repeated ads”')).toBeTruthy();
    expect(screen.getByText(/Buy my token/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Note (optional)'), {
      target: { value: 'No rule broken' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dismiss' }));

    await waitFor(() =>
      expect(apiPost).toHaveBeenCalledWith('/v1/admin/reports/r1/dismiss', {
        note: 'No rule broken',
      }),
    );
    await waitFor(() => expect(screen.getByText('No open reports.')).toBeTruthy());
  });

  it('shows an empty state when the queue has no reports', async () => {
    routes({ reports: [] });
    render(React.createElement(AdminScreen));

    await waitFor(() => expect(screen.getByText('No open reports.')).toBeTruthy());
    expect(screen.getByText('Open reports')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('All systems normal')).toBeTruthy());
  });

  it('shows host health rows and warns at 85% disk and stale backups', async () => {
    routes({
      reports: [],
      health: health({
        status: 'warn',
        disk: {
          ok: false,
          path: '/',
          totalBytes: 100 * 1024 ** 3,
          usedBytes: 91 * 1024 ** 3,
          freeBytes: 9 * 1024 ** 3,
          usedPercent: 91,
          warnAtPercent: 85,
        },
        backup: {
          ok: false,
          dir: '/app/backups',
          newestAt: '2026-12-24T03:15:00.000Z',
          ageHours: 72,
          maxAgeHours: 48,
        },
        livekit: { configured: true, ok: false, latencyMs: 2500, error: 'timed out' },
      }),
    });
    render(React.createElement(AdminScreen));

    await waitFor(() => expect(screen.getByText('Needs attention')).toBeTruthy());
    const list = screen.getByLabelText('Host health');
    expect(within(list).getByText('Database')).toBeTruthy();
    expect(within(list).getByText('Low disk space')).toBeTruthy();
    expect(within(list).getByText(/91% used/)).toBeTruthy();
    expect(within(list).getByText(/warn at 85%/)).toBeTruthy();
    expect(within(list).getByText('Stale')).toBeTruthy();
    expect(within(list).getByText(/3 days old/)).toBeTruthy();
    expect(within(list).getByText('LiveKit')).toBeTruthy();
    expect(within(list).getByText('Down')).toBeTruthy();
  });

  it('shows the error state when the queue fails to load', async () => {
    routes({ fail: true });
    render(React.createElement(AdminScreen));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Could not load the moderation queue');
  });

  it('looks up an account and shows its status and history', async () => {
    routes({ reports: [] });
    render(React.createElement(AdminScreen));
    await waitFor(() => expect(apiGet).toHaveBeenCalled());

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'sable' } });
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));

    await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/v1/admin/users/sable'));
    await waitFor(() => expect(screen.getByText('Rune Kael')).toBeTruthy());
    expect(screen.getByText('@sable')).toBeTruthy();
    expect(screen.getByText(/Banned 12\/14\/2026/)).toBeTruthy();
    expect(screen.getByText(/BAN/)).toBeTruthy();
    // A banned account gets no new recovery code.
    expect(screen.queryByRole('button', { name: 'New recovery code' })).toBeNull();
  });

  it('creates, copies and revokes sign-up invite codes', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    routes({ invites: [inviteItem()] });
    apiPost.mockImplementation((path: string) => {
      if (path === '/v1/admin/signup-invites') {
        return Promise.resolve({
          invite: inviteItem({ id: 'i2', code: 'NEWCODE123456789', maxUses: 3 }),
        });
      }
      if (path === '/v1/admin/signup-invites/i1/revoke') {
        return Promise.resolve({
          invite: inviteItem({ state: 'REVOKED', revokedAt: '2026-12-31T13:00:00.000Z' }),
        });
      }
      return Promise.reject(new Error(`unexpected ${path}`));
    });

    render(React.createElement(AdminScreen));
    const list = await screen.findByLabelText('Sign-up invites');
    expect(within(list).getByText('ABCDEFGHIJKLMNOP')).toBeTruthy();
    expect(within(list).getByText('Active')).toBeTruthy();
    expect(within(list).getByText(/0 of 1 used/)).toBeTruthy();
    expect(
      within(list).getByText(`${window.location.origin}/?invite=ABCDEFGHIJKLMNOP`),
    ).toBeTruthy();

    fireEvent.click(within(list).getByRole('button', { name: 'Copy link' }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        `${window.location.origin}/?invite=ABCDEFGHIJKLMNOP`,
      ),
    );

    fireEvent.change(screen.getByLabelText('Uses'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create code' }));
    await waitFor(() =>
      expect(apiPost).toHaveBeenCalledWith('/v1/admin/signup-invites', {
        maxUses: 3,
        expiresInHours: 168,
      }),
    );
    expect(await screen.findByText('NEWCODE123456789')).toBeTruthy();

    const row = within(list).getByText('ABCDEFGHIJKLMNOP').closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Revoke' }));
    const confirm = screen.getByRole('dialog', { name: 'Revoke this invite code?' });
    expect(confirm.textContent).toContain('ABCDEFGHIJKLMNOP');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Revoke code' }));

    await waitFor(() =>
      expect(apiPost).toHaveBeenCalledWith('/v1/admin/signup-invites/i1/revoke', {}),
    );
  });

  it('shows a message when copying an invite code fails and clears it on the next copy', async () => {
    const writeText = vi
      .fn()
      .mockRejectedValueOnce(new Error('denied'))
      .mockResolvedValueOnce(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    routes({ invites: [inviteItem()] });

    render(React.createElement(AdminScreen));
    const list = await screen.findByLabelText('Sign-up invites');
    const copyCode = within(list).getByRole('button', { name: 'Copy code' });
    fireEvent.click(copyCode);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Could not copy. Select the code or link and copy it by hand.');
    expect(copyCode.textContent).toBe('Copy code');

    fireEvent.click(copyCode);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText).toHaveBeenLastCalledWith('ABCDEFGHIJKLMNOP');
    expect(within(list).getByRole('button', { name: 'Copied' })).toBeTruthy();
  });

  it('shows the copy message when the browser has no clipboard', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    });
    routes({ invites: [inviteItem()] });

    render(React.createElement(AdminScreen));
    const list = await screen.findByLabelText('Sign-up invites');
    fireEvent.click(within(list).getByRole('button', { name: 'Copy link' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Could not copy. Select the code or link and copy it by hand.');
  });

  it('makes a new recovery code after a confirm and shows it once', async () => {
    routes({
      reports: [],
    });
    apiGet.mockImplementation((path: string) => {
      if (path === '/v1/admin/stats') return Promise.resolve({ stats: stats() });
      if (path.startsWith('/v1/admin/reports')) return Promise.resolve({ reports: [] });
      if (path.startsWith('/v1/admin/users/')) {
        const active = lookup();
        active.user = { ...active.user, bannedAt: null, banReason: null };
        return Promise.resolve({ lookup: active });
      }
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    apiPost.mockResolvedValue({ recoveryCode: 'WXYZ-2345-6789-ABCD' });

    render(React.createElement(AdminScreen));
    await waitFor(() => expect(apiGet).toHaveBeenCalled());

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'sable' } });
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'New recovery code' })).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'New recovery code' }));
    const confirm = screen.getByRole('dialog', { name: 'Make a new recovery code?' });
    expect(confirm.textContent).toContain('@sable');
    fireEvent.click(within(confirm).getByRole('button', { name: 'New code' }));

    await waitFor(() => expect(apiPost).toHaveBeenCalledWith('/v1/admin/users/sable/recovery-code'));
    const shown = await screen.findByRole('dialog', { name: 'New recovery code' });
    expect(shown.textContent).toContain('WXYZ-2345-6789-ABCD');
    expect(shown.textContent).toContain('@sable');

    fireEvent.click(within(shown).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New recovery code' })).toBeNull());
  });
});
