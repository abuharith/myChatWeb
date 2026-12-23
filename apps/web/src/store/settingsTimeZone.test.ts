import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserSettingsDTO } from '@voidlink/shared';

const apiPatch = vi.hoisted(() => vi.fn());
const currentPushSubscription = vi.hoisted(() => vi.fn());

vi.mock('../lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: apiPatch, delete: vi.fn() },
  ApiError: class ApiError extends Error {},
}));

vi.mock('../lib/push', () => ({
  PUSH_WORKER_PATH: '/sw.js',
  pushSupported: () => true,
  registerPushWorker: vi.fn(),
  subscribeToPush: vi.fn(),
  currentPushSubscription,
  urlBase64ToBytes: vi.fn(),
}));

import { useSettingsStore } from './settings';

function settings(overrides: Partial<UserSettingsDTO> = {}): UserSettingsDTO {
  return {
    readReceipts: true,
    lastSeenVisible: true,
    whoCanCall: 'EVERYONE',
    whoCanMessage: 'EVERYONE',
    storyVisibility: 'CONTACTS',
    themeIntensity: 1,
    reducedMotion: false,
    lowPowerMode: false,
    highContrast: false,
    largerText: false,
    ambientHum: true,
    grainEnabled: true,
    masterVolume: 0.7,
    soundPack: 'titan',
    soundOnMessage: true,
    soundOnCall: true,
    soundOnSend: true,
    pushEnabled: true,
    desktopEnabled: true,
    dndStartsAt: '22:00',
    dndEndsAt: '07:00',
    timeZone: 'America/New_York',
    ...overrides,
  };
}

describe('settings store quiet-hours zone', () => {
  beforeEach(() => {
    useSettingsStore.getState().reset();
    apiPatch.mockReset();
    currentPushSubscription.mockReset();
    currentPushSubscription.mockResolvedValue(null);
  });

  it('saves the new device zone without touching the window', async () => {
    const before = settings();
    apiPatch.mockResolvedValue({ ...before, timeZone: 'Asia/Tokyo' });
    useSettingsStore.setState({ settings: before, status: 'ready' });

    await useSettingsStore.getState().syncTimeZone('Asia/Tokyo');

    expect(apiPatch).toHaveBeenCalledWith('/v1/users/me/settings', {
      timeZone: 'Asia/Tokyo',
    });
    expect(useSettingsStore.getState().settings).toMatchObject({
      dndStartsAt: '22:00',
      dndEndsAt: '07:00',
      timeZone: 'Asia/Tokyo',
    });
  });

  it('moves this device subscription zone as well as the account fallback', async () => {
    const before = settings();
    apiPatch.mockImplementation((url: string) =>
      url === '/v1/users/me/settings'
        ? Promise.resolve({ ...before, timeZone: 'Asia/Tokyo' })
        : Promise.resolve({ updated: true }),
    );
    currentPushSubscription.mockResolvedValue({
      endpoint: 'https://push.example.test/this-device',
    });
    useSettingsStore.setState({ settings: before, status: 'ready' });

    await useSettingsStore.getState().syncTimeZone('Asia/Tokyo');

    expect(apiPatch).toHaveBeenNthCalledWith(1, '/v1/users/me/settings', {
      timeZone: 'Asia/Tokyo',
    });
    expect(apiPatch).toHaveBeenNthCalledWith(2, '/v1/push/zone', {
      endpoint: 'https://push.example.test/this-device',
      timeZone: 'Asia/Tokyo',
    });
  });

  it('makes no request when the saved zone is the device zone', async () => {
    useSettingsStore.setState({ settings: settings(), status: 'ready' });

    await useSettingsStore.getState().syncTimeZone('America/New_York');

    expect(apiPatch).not.toHaveBeenCalled();
  });

  it('keeps the saved settings when the write fails', async () => {
    const before = settings();
    apiPatch.mockRejectedValue(new Error('offline'));
    useSettingsStore.setState({ settings: before, status: 'ready' });

    await useSettingsStore.getState().syncTimeZone('Asia/Tokyo');

    expect(useSettingsStore.getState().settings).toEqual(before);
    expect(useSettingsStore.getState().error).toBeNull();
  });
});
