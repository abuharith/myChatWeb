import { create } from 'zustand';
import type { SessionDTO, UpdateSettingsInput, UserSettingsDTO } from '@voidlink/shared';
import { api, ApiError } from '../lib/api';
import { deviceTimeZone, zoneSyncPatch } from '../lib/deviceZone';
import { currentPushSubscription } from '../lib/push';
import { useUiStore } from './ui';

interface SettingsState {
  settings: UserSettingsDTO | null;
  sessions: SessionDTO[];
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  load: () => Promise<void>;
  /** Resolves true when the server saved the patch; false puts the old value back. */
  update: (patch: UpdateSettingsInput) => Promise<boolean>;
  /** Moves a saved quiet-hours window to this device's zone; no window, no write. */
  syncTimeZone: (zone?: string | null) => Promise<void>;
  loadSessions: () => Promise<void>;
  revokeSession: (id: string) => Promise<void>;
  /** Ends every session of the account, including this device. */
  revokeAllSessions: () => Promise<void>;
  saveProfile: (input: {
    displayName?: string;
    avatarUrl?: string | null;
  }) => Promise<void>;
  reset: () => void;
}

/** Appearance flags live in the UI store, so one tone change restyles the app. */
function applyAppearance(settings: UserSettingsDTO) {
  useUiStore.getState().setFlags({
    lowPower: settings.lowPowerMode,
    reducedMotion: settings.reducedMotion,
    highContrast: settings.highContrast,
    largerText: settings.largerText,
    grainEnabled: settings.grainEnabled,
    themeIntensity: settings.themeIntensity,
  });
}

/** One sync at a time: a focus and a visibility change often arrive together. */
let zoneSyncInFlight = false;

/**
 * This device's own subscription keeps its zone, so it wins for this device
 * while the account zone stays the fallback for the others. Silent like the
 * account write: a miss is retried on the next focus or beat.
 */
async function syncDeviceZone(timeZone: string): Promise<void> {
  try {
    const subscription = await currentPushSubscription();
    if (!subscription) return;
    await api.patch('/v1/push/zone', { endpoint: subscription.endpoint, timeZone });
  } catch {
    // Not an error the person can act on; the next sync tries again.
  }
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: null,
  sessions: [],
  status: 'idle',
  error: null,

  load: async () => {
    set({ status: 'loading', error: null });
    try {
      const settings = await api.get<UserSettingsDTO>('/v1/users/me/settings');
      applyAppearance(settings);
      set({ settings, status: 'ready' });
    } catch (error) {
      set({
        status: 'error',
        error: error instanceof ApiError ? error.message : 'Could not load settings',
      });
    }
  },

  update: async (patch) => {
    const previous = get().settings;
    // Optimistic: a toggle must not wait for the round trip to move.
    if (previous) {
      const next = { ...previous, ...patch } as UserSettingsDTO;
      applyAppearance(next);
      set({ settings: next });
    }
    try {
      const settings = await api.patch<UserSettingsDTO>('/v1/users/me/settings', patch);
      applyAppearance(settings);
      set({ settings, error: null });
      return true;
    } catch (error) {
      if (previous) applyAppearance(previous);
      set({
        settings: previous,
        error: error instanceof ApiError ? error.message : 'Could not save that setting',
      });
      return false;
    }
  },

  syncTimeZone: async (zone = deviceTimeZone()) => {
    const patch = zoneSyncPatch(get().settings, zone);
    if (!patch || zoneSyncInFlight) return;
    zoneSyncInFlight = true;
    try {
      const settings = await api.patch<UserSettingsDTO>('/v1/users/me/settings', patch);
      applyAppearance(settings);
      set({ settings });
      await syncDeviceZone(patch.timeZone);
    } catch {
      // A zone that did not save is retried on the next focus; it is not an error
      // the person can act on, so it does not reach the Settings error line.
    } finally {
      zoneSyncInFlight = false;
    }
  },

  loadSessions: async () => {
    try {
      set({ sessions: await api.get<SessionDTO[]>('/v1/users/me/sessions') });
    } catch (error) {
      set({ error: error instanceof ApiError ? error.message : 'Could not load sessions' });
    }
  },

  revokeSession: async (id) => {
    await api.delete(`/v1/users/me/sessions/${id}`);
    set({ sessions: get().sessions.filter((session) => session.id !== id) });
  },

  revokeAllSessions: async () => {
    await api.delete('/v1/users/me/sessions');
    set({ sessions: [] });
  },

  saveProfile: async (input) => {
    await api.patch('/v1/users/me', input);
  },

  reset: () => set({ settings: null, sessions: [], status: 'idle', error: null }),
}));
