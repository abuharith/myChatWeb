// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ContactDTO } from '@voidlink/shared';

const apiGet = vi.hoisted(() => vi.fn());

vi.mock('../lib/api', () => ({
  api: { get: apiGet, post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  ApiError: class ApiError extends Error {},
}));

import { AdminScreen } from './AdminScreen';
import { CallsScreen } from './CallsScreen';
import { ContactsScreen } from './ContactsScreen';
import { StatusScreen } from './StatusScreen';
import { useAuthStore } from '../store/auth';
import { useAdminStore } from '../store/admin';
import { useCallStore } from '../store/call';
import { useChatStore } from '../store/chat';
import { useContactsStore } from '../store/contacts';
import { useStoriesStore } from '../store/stories';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('loading skeletons and error retries (D21)', () => {
  beforeEach(() => {
    apiGet.mockReset();
    useAdminStore.getState().reset();
    useContactsStore.getState().reset();
    useStoriesStore.getState().reset();
    useCallStore.setState({ phase: 'idle', endedReason: null });
    useChatStore.setState({ conversations: [], messages: {}, activeId: null });
    useAuthStore.setState({
      user: {
        id: 'me',
        username: 'me',
        displayName: 'Ashka Vorn',
        email: 'ashka@example.test',
        avatarUrl: null,
        role: 'USER',
        presence: 'ONLINE',
        createdAt: new Date().toISOString(),
      } as never,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('Calls: shows skeleton rows while loading and a 44 px retry after a failure', async () => {
    const first = deferred<never>();
    apiGet.mockReturnValueOnce(first.promise);
    render(React.createElement(CallsScreen));

    const loading = await screen.findByText('Loading calls');
    expect(loading.closest('[role="status"]')).toBeTruthy();
    expect(screen.getByTestId('skeleton')).toBeTruthy();
    const blocks = document.querySelectorAll('[data-testid="skeleton"] .skeleton');
    expect(blocks.length).toBeGreaterThan(0);

    await act(async () => {
      first.reject(new Error('down'));
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('down');
    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(retry.className).toContain('min-h-11');

    apiGet.mockResolvedValueOnce({ calls: [], nextCursor: null, hasMore: false });
    fireEvent.click(retry);
    expect(await screen.findByText('No calls yet')).toBeTruthy();
    expect(screen.queryByTestId('skeleton')).toBeNull();
  });

  it('Contacts: shows skeleton rows, then reloads the list from Try again', async () => {
    const first = deferred<{ contacts: ContactDTO[] }>();
    apiGet.mockImplementation((path: string) =>
      path === '/v1/contacts' ? first.promise : Promise.resolve({ blocked: [] }),
    );
    render(React.createElement(ContactsScreen));

    expect(await screen.findByText('Loading contacts')).toBeTruthy();
    expect(screen.getByTestId('skeleton')).toBeTruthy();
    expect(screen.queryByText('No contacts yet. Find someone by name or username.')).toBeNull();

    await act(async () => {
      first.reject(new Error('down'));
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Could not load contacts');
    // The empty-state card must not sit under the error as if the list were empty.
    expect(screen.queryByText('No contacts yet. Find someone by name or username.')).toBeNull();

    const contact = {
      user: {
        id: 'friend-1',
        username: 'rune',
        displayName: 'Rune Kael',
        avatarUrl: null,
        presence: 'ONLINE' as const,
        lastSeenAt: null,
      },
      alias: null,
      favorite: false,
      createdAt: '2026-12-04T10:00:00.000Z',
    };
    apiGet.mockImplementation((path: string) =>
      path === '/v1/contacts'
        ? Promise.resolve({ contacts: [contact] })
        : Promise.resolve({ blocked: [] }),
    );
    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(retry.className).toContain('min-h-11');
    fireEvent.click(retry);
    expect(await screen.findByText('Rune Kael')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Status: shows skeleton rows and a retry card instead of a blank empty state', async () => {
    const first = deferred<never>();
    apiGet.mockReturnValueOnce(first.promise);
    render(React.createElement(StatusScreen));

    expect(await screen.findByText('Loading stories')).toBeTruthy();
    expect(screen.getByTestId('skeleton')).toBeTruthy();

    await act(async () => {
      first.reject(new Error('down'));
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Could not load stories');
    expect(screen.queryByText('No stories yet')).toBeNull();
    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(retry.className).toContain('min-h-11');

    apiGet.mockResolvedValueOnce({ groups: [] });
    fireEvent.click(retry);
    expect(await screen.findByText('No stories yet')).toBeTruthy();
  });

  it('Admin: shows stat and report skeletons while loading and retries the queue', async () => {
    const stats = deferred<never>();
    const reports = deferred<never>();
    const health = deferred<never>();
    const invites = deferred<never>();
    const storage = deferred<never>();
    apiGet
      .mockReturnValueOnce(stats.promise)
      .mockReturnValueOnce(reports.promise)
      .mockReturnValueOnce(health.promise)
      .mockReturnValueOnce(invites.promise)
      .mockReturnValueOnce(storage.promise);
    render(React.createElement(AdminScreen));

    expect(await screen.findByText('Loading reports')).toBeTruthy();
    expect(screen.getByTestId('skeleton')).toBeTruthy();
    // Four stat cards show placeholder bars instead of an em dash while loading.
    expect(screen.queryByText('—')).toBeNull();

    await act(async () => {
      stats.reject(new Error('down'));
      reports.reject(new Error('down'));
      health.reject(new Error('down'));
      invites.reject(new Error('down'));
      storage.reject(new Error('down'));
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Could not load the moderation queue');
    expect(screen.queryByText('No open reports.')).toBeNull();
    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(retry.className).toContain('min-h-11');

    apiGet.mockImplementation((path: string) => {
      if (path === '/v1/admin/stats') {
        return Promise.resolve({
          stats: {
            totalUsers: 12,
            openReports: 0,
            messagesPerDay: [],
            callsPerDay: [],
          },
        });
      }
      if (path === '/v1/admin/health') {
        return Promise.resolve({
          health: {
            status: 'ok',
            checkedAt: new Date().toISOString(),
            api: { ok: true, uptimeSeconds: 60 },
            database: { ok: true, latencyMs: 1 },
            storage: { ok: true, latencyMs: 1 },
            livekit: { configured: false, ok: null, latencyMs: null },
            coturn: { configured: false, ok: null, latencyMs: null },
            disk: {
              ok: true,
              path: '/',
              totalBytes: 100,
              usedBytes: 50,
              freeBytes: 50,
              usedPercent: 50,
              warnAtPercent: 85,
            },
            backup: {
              ok: true,
              dir: 'backups',
              newestAt: new Date().toISOString(),
              ageHours: 1,
              maxAgeHours: 48,
            },
          },
        });
      }
      if (path === '/v1/admin/signup-invites') {
        return Promise.resolve({ invites: [] });
      }
      if (path === '/v1/admin/storage') {
        return Promise.resolve({
          storage: {
            total: { attachments: 0, bytes: 0 },
            users: [],
            largest: [],
            disk: null,
            generatedAt: new Date().toISOString(),
          },
        });
      }
      return Promise.resolve({ reports: [] });
    });
    fireEvent.click(retry);
    expect(await screen.findByText('No open reports.')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
