// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { UserSettingsDTO } from '@voidlink/shared';

const apiGet = vi.hoisted(() => vi.fn());
const apiPost = vi.hoisted(() => vi.fn());
const apiPatch = vi.hoisted(() => vi.fn());
const apiDelete = vi.hoisted(() => vi.fn());
const authLogout = vi.hoisted(() => vi.fn(async () => {}));
const playSound = vi.hoisted(() => vi.fn(() => true));
const refreshUser = vi.hoisted(() => vi.fn(async () => {}));
const pushRefresh = vi.hoisted(() => vi.fn(async () => {}));

vi.mock('../lib/api', () => ({
  api: { get: apiGet, post: apiPost, patch: apiPatch, delete: apiDelete },
  ApiError: class ApiError extends Error {},
}));
vi.mock('../lib/sound', () => ({ playSound }));
vi.mock('../store/auth', () => ({
  useAuthStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      user: { displayName: 'Ashka Vorn', avatarUrl: null },
      refreshUser,
      logout: authLogout,
    }),
}));
vi.mock('../store/push', () => {
  const state = {
    status: 'off',
    busy: false,
    error: null,
    message: null,
    refresh: pushRefresh,
    enable: vi.fn(),
    disable: vi.fn(),
    sendTest: vi.fn(),
  };
  return {
    usePushStore: (selector: (value: typeof state) => unknown) => selector(state),
  };
});

import { SettingsScreen } from './SettingsScreen';
import { useSettingsStore } from '../store/settings';
import { useUiStore } from '../store/ui';
import { useToastStore } from '../store/toast';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function makeSettings(overrides: Partial<UserSettingsDTO> = {}): UserSettingsDTO {
  return {
    readReceipts: true,
    lastSeenVisible: true,
    whoCanCall: 'CONTACTS',
    whoCanMessage: 'EVERYONE',
    storyVisibility: 'CONTACTS',
    themeIntensity: 1,
    reducedMotion: false,
    lowPowerMode: false,
    highContrast: false,
    largerText: false,
    ambientHum: false,
    grainEnabled: true,
    masterVolume: 0.7,
    soundPack: 'titan',
    soundOnMessage: true,
    soundOnCall: true,
    soundOnSend: true,
    pushEnabled: true,
    desktopEnabled: true,
    dndStartsAt: null,
    dndEndsAt: null,
    timeZone: null,
    ...overrides,
  };
}

let current = makeSettings();

function renderScreen(settings: UserSettingsDTO = current) {
  current = settings;
  useSettingsStore.setState({ settings, status: 'ready', error: null, sessions: [] });
  return render(React.createElement(SettingsScreen));
}

function toastMessages(): string[] {
  return useToastStore.getState().toasts.map((toast) => toast.message);
}

describe('Settings screen (WP8)', () => {
  beforeAll(() => {
    apiGet.mockImplementation(async (url: string) =>
      url.includes('sessions')
        ? [
            {
              id: 's1',
              userAgent:
                'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              createdAt: '2026-12-20T10:00:00.000Z',
              lastUsedAt: '2026-12-22T10:00:00.000Z',
              expiresAt: '2027-01-20T10:00:00.000Z',
              current: false,
            },
          ]
        : {},
    );
  });

  beforeEach(() => {
    cleanup();
    apiPost.mockReset();
    apiPatch.mockReset();
    apiDelete.mockReset();
    authLogout.mockClear();
    playSound.mockClear();
    apiPatch.mockImplementation(async (_url: string, patch: Partial<UserSettingsDTO>) => ({
      ...current,
      ...patch,
    }));
    localStorage.removeItem('voidlink:theme');
    useUiStore.setState({
      theme: 'dark',
      lowPower: false,
      forceReducedMotion: false,
      highContrast: false,
      largerText: false,
      grainEnabled: true,
      themeIntensity: 1,
    });
    useToastStore.getState().clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('puts the five sections in wrapping 44 px tabs', () => {
    renderScreen();
    const tabs = screen.getByTestId('settings-tabs');
    expect(tabs.className).toContain('flex-wrap');
    expect(tabs.className).not.toContain('overflow-x-auto');
    const buttons = Array.from(tabs.querySelectorAll('button'));
    expect(buttons.map((button) => button.textContent)).toEqual([
      'Profile',
      'Privacy',
      'Notifications',
      'Appearance',
      'Devices',
    ]);
    for (const button of buttons) {
      expect(button.className).toContain('min-h-11');
      expect(button.className).toContain('shrink-0');
      expect(button.className).not.toContain('uppercase');
      expect(button.className).toContain('text-sm');
    }
  });

  it('applies High contrast and Larger text at once and confirms the save', async () => {
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Appearance' }));

    fireEvent.click(screen.getByRole('switch', { name: /High contrast/ }));
    expect(useUiStore.getState().highContrast).toBe(true);
    expect(useSettingsStore.getState().settings?.highContrast).toBe(true);
    await waitFor(() => expect(toastMessages()).toContain('Appearance saved.'));
    expect(apiPatch).toHaveBeenCalledWith('/v1/users/me/settings', { highContrast: true });

    fireEvent.click(screen.getByRole('switch', { name: /Larger text/ }));
    expect(useUiStore.getState().largerText).toBe(true);
    await waitFor(() =>
      expect(apiPatch).toHaveBeenCalledWith('/v1/users/me/settings', { largerText: true }),
    );
    expect(screen.getByText('Makes all text about one tenth larger.')).toBeTruthy();
    expect(screen.getByText('Stronger borders and brighter text on every screen.')).toBeTruthy();
    // Two quick saves share one confirmation instead of stacking copies.
    expect(
      toastMessages().filter((message) => message === 'Appearance saved.').length,
    ).toBe(1);
  });

  it('saves the theme choice on this device and follows it at once', () => {
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Appearance' }));
    const select = screen.getByRole('combobox');
    fireEvent.change(select, { target: { value: 'light' } });
    expect(useUiStore.getState().theme).toBe('light');
    expect(localStorage.getItem('voidlink:theme')).toBe('light');
    expect(toastMessages()).toContain('Appearance saved.');
    expect(apiPatch).not.toHaveBeenCalled();
    fireEvent.change(select, { target: { value: 'system' } });
    expect(useUiStore.getState().theme).toBe('system');
    expect(localStorage.getItem('voidlink:theme')).toBe('system');
  });

  it('reverts an appearance switch and shows the error when the save fails', async () => {
    apiPatch.mockRejectedValueOnce(new Error('offline'));
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Appearance' }));

    fireEvent.click(screen.getByRole('switch', { name: /High contrast/ }));
    expect(useUiStore.getState().highContrast).toBe(true);

    await screen.findByRole('alert');
    expect(screen.getByRole('alert').textContent).toBe('Could not save that setting');
    expect(useUiStore.getState().highContrast).toBe(false);
    expect(toastMessages()).not.toContain('Appearance saved.');
  });

  it('previews theme intensity while the slider moves and saves once on release', async () => {
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Appearance' }));
    const slider = screen.getByLabelText('Theme intensity');

    fireEvent.change(slider, { target: { value: '1.3' } });
    expect(useUiStore.getState().themeIntensity).toBe(1.3);
    expect(screen.getByText('130%')).toBeTruthy();
    expect(apiPatch).not.toHaveBeenCalled();

    fireEvent.pointerUp(slider);
    await waitFor(() =>
      expect(apiPatch).toHaveBeenCalledWith('/v1/users/me/settings', { themeIntensity: 1.3 }),
    );
    await waitFor(() => expect(toastMessages()).toContain('Appearance saved.'));
    expect(apiPatch).toHaveBeenCalledTimes(1);
    expect(screen.getByText('How strong the glow and colour are. Changes show at once.')).toBeTruthy();
  });

  it('previews a sound pack, plays the sample and saves the choice', async () => {
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));

    fireEvent.click(screen.getByRole('button', { name: 'Play preview' }));
    expect(playSound).toHaveBeenCalledWith('titan', 'message', 0.7);

    const select = screen.getByLabelText(/Sound pack/);
    fireEvent.change(select, { target: { value: 'monolith' } });
    expect(playSound).toHaveBeenCalledWith('monolith', 'message', 0.7);
    await waitFor(() =>
      expect(apiPatch).toHaveBeenCalledWith('/v1/users/me/settings', { soundPack: 'monolith' }),
    );
    await waitFor(() => expect(toastMessages()).toContain('Sound saved.'));

    // Silent has nothing to play, so the preview button is off.
    current = { ...current, soundPack: 'monolith' };
    useSettingsStore.setState({ settings: { ...current, soundPack: 'silent' } });
    cleanup();
    renderScreen({ ...current, soundPack: 'silent' });
    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    expect(
      (screen.getByRole('button', { name: 'Play preview' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText('Silent has no sounds.')).toBeTruthy();
  });

  it('explains every notification toggle and select', () => {
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    for (const hint of [
      /The tones for new messages, calls and sends\./,
      /Loudness of the sounds and previews\./,
      /Play a short tone when a new message arrives\./,
      /Ring when someone calls you\./,
      /Play a soft click when a message leaves\./,
      /Show a notification while VoidLink is open in this browser\./,
    ]) {
      expect(screen.getByText(hint)).toBeTruthy();
    }
    expect(screen.getByText(/Push notifications pause inside this window/)).toBeTruthy();
  });

  it('replaces the roadmap copy in the profile hint', () => {
    renderScreen();
    expect(
      screen.getByText('Paste a link to an image. It shows on your profile and in chats.'),
    ).toBeTruthy();
    expect(screen.queryByText(/later pass/i)).toBeNull();
  });

  it('names devices in plain words and keeps the whole Sign out button', async () => {
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Devices' }));

    const name = await screen.findByText('Chrome on Linux');
    expect(screen.queryByText(/Mozilla\/5\.0/)).toBeNull();
    expect(name.getAttribute('title')).toContain('Mozilla/5.0');
    const signOut = screen.getByRole('button', { name: 'Sign out' });
    expect(signOut.className).toContain('min-h-11');
    expect(signOut.className).toContain('shrink-0');
    expect(signOut.textContent).toBe('Sign out');
  });

  it('prepares a data export from Privacy and shows a 1-hour download link', async () => {
    apiPost.mockResolvedValueOnce({
      url: '/v1/exports/u1?token=abc',
      fileName: 'voidlink-export-2027-01-02.zip',
      sizeBytes: 2048,
      expiresAt: '2027-01-02T11:00:00.000Z',
    });
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Privacy' }));

    const button = screen.getByRole('button', { name: 'Download my data' });
    expect(button.className).toContain('min-h-11');
    expect(screen.getByText(/Photos and videos are listed, not included\./)).toBeTruthy();
    fireEvent.click(button);

    await waitFor(() => expect(apiPost).toHaveBeenCalledWith('/v1/users/me/export'));
    const link = await screen.findByRole('link', {
      name: /Save voidlink-export-2027-01-02\.zip \(2 KB\)/,
    });
    expect(link.getAttribute('href')).toBe('/v1/exports/u1?token=abc');
    expect(link.getAttribute('download')).toBe('voidlink-export-2027-01-02.zip');
    expect(link.className).toContain('min-h-11');
    expect(screen.getByRole('status').textContent).toContain('The link works for 1 hour');
  });

  it('shows the export error and lets the person try again', async () => {
    apiPost.mockRejectedValueOnce(new Error('offline'));
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Privacy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Download my data' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Could not make your export. Try again.');
    expect(screen.queryByRole('link')).toBeNull();
    const button = screen.getByRole('button', { name: 'Download my data' }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);

    apiPost.mockResolvedValueOnce({
      url: '/v1/exports/u1?token=def',
      fileName: 'voidlink-export-2027-01-02.zip',
      sizeBytes: 700,
      expiresAt: '2027-01-02T11:00:00.000Z',
    });
    fireEvent.click(button);
    await screen.findByRole('link', { name: /Save voidlink-export-2027-01-02\.zip \(700 B\)/ });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('signs every device out from the Devices panel', async () => {
    apiDelete.mockResolvedValueOnce({ revoked: true, count: 2 });
    renderScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Devices' }));

    const signOutAll = await screen.findByRole('button', { name: 'Sign out all devices' });
    expect(signOutAll.className).toContain('min-h-11');
    fireEvent.click(signOutAll);
    expect(screen.getByRole('heading', { name: 'Sign out all devices?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out all' }));

    await waitFor(() => expect(authLogout).toHaveBeenCalled());
    expect(apiDelete).toHaveBeenCalledWith('/v1/users/me/sessions');
  });
});
