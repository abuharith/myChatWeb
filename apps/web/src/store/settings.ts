import { create } from 'zustand';
import type { SessionDTO, UpdateSettingsInput, UserSettingsDTO } from '@voidlink/shared';
import { api, ApiError } from '../lib/api';
import { useUiStore } from './ui';

interface SettingsState {
  settings: UserSettingsDTO | null;
  sessions: SessionDTO[];
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  load: () => Promise<void>;
  update: (patch: UpdateSettingsInput) => Promise<void>;
  loadSessions: () => Promise<void>;
  revokeSession: (id: string) => Promise<void>;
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
  });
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
    } catch (error) {
      set({
        settings: previous,
        error: error instanceof ApiError ? error.message : 'Could not save that setting',
      });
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

  saveProfile: async (input) => {
    await api.patch('/v1/users/me', input);
  },

  reset: () => set({ settings: null, sessions: [], status: 'idle', error: null }),
}));
