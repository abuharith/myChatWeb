import { create } from 'zustand';
import type { AuthResponse, AuthUserDTO } from '@voidlink/shared';
import { api, ApiError, refreshSession, setAccessToken } from '../lib/api';
import { disconnectRealtime } from '../lib/socket';
import { markWelcomePending } from '../lib/welcome';
import { useChatStore } from './chat';
import { useSearchStore } from './search';
import { useSettingsStore } from './settings';
import { usePushStore } from './push';

type AuthStatus = 'booting' | 'anonymous' | 'authenticated';

interface AuthState {
  status: AuthStatus;
  user: AuthUserDTO | null;
  pending: boolean;
  error: string | null;
  bootstrap: () => Promise<void>;
  login: (identifier: string, password: string) => Promise<boolean>;
  register: (input: {
    username: string;
    displayName: string;
    email: string;
    password: string;
  }) => Promise<boolean>;
  logout: () => Promise<void>;
  /** After a profile change, so the shell shows the new name and avatar. */
  refreshUser: () => Promise<void>;
  clearError: () => void;
}

function applySession(session: AuthResponse) {
  setAccessToken(session.accessToken);
  useChatStore.getState().startSession(session.user.id, session.accessToken);
}

export const useAuthStore = create<AuthState>((set) => ({
  status: 'booting',
  user: null,
  pending: false,
  error: null,

  clearError: () => set({ error: null }),

  bootstrap: async () => {
    try {
      const session = await refreshSession();
      if (session) {
        applySession(session);
        set({ status: 'authenticated', user: session.user, error: null });
      } else {
        set({ status: 'anonymous', user: null });
      }
    } catch {
      set({ status: 'anonymous', user: null });
    }
  },

  login: async (identifier, password) => {
    set({ pending: true, error: null });
    try {
      const session = await api.post<AuthResponse>('/v1/auth/login', {
        identifier,
        password,
      });
      applySession(session);
      set({ status: 'authenticated', user: session.user, pending: false });
      return true;
    } catch (error) {
      set({
        pending: false,
        error: error instanceof ApiError ? error.message : 'Could not reach the gate',
      });
      return false;
    }
  },

  register: async (input) => {
    set({ pending: true, error: null });
    try {
      const session = await api.post<AuthResponse>('/v1/auth/register', input);
      // Set the flag before the shell mounts, so the welcome dialog opens.
      markWelcomePending(session.user.id);
      applySession(session);
      set({ status: 'authenticated', user: session.user, pending: false });
      return true;
    } catch (error) {
      set({
        pending: false,
        error: error instanceof ApiError ? error.message : 'Could not reach the gate',
      });
      return false;
    }
  },

  logout: async () => {
    // Drop this device's push first: the server row needs the session token, and
    // the account that just left must stop ringing a device it no longer owns.
    await usePushStore.getState().detach();
    await api.post('/v1/auth/logout').catch(() => {});
    disconnectRealtime();
    useChatStore.getState().reset();
    useSearchStore.getState().reset();
    useSettingsStore.getState().reset();
    usePushStore.getState().reset();
    setAccessToken(null);
    set({ status: 'anonymous', user: null });
  },

  refreshUser: async () => {
    const { user } = await api.get<{ user: AuthUserDTO }>('/v1/auth/me');
    set({ user });
  },
}));
