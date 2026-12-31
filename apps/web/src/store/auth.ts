import { create } from 'zustand';
import type { AuthRecoveryResponse, AuthResponse, AuthUserDTO } from '@voidlink/shared';
import { api, ApiError, refreshSession, setAccessToken } from '../lib/api';
import { currentPushSubscription } from '../lib/push';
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
  /** A fresh recovery code to show once, after sign-up or a password reset. */
  recoveryCode: string | null;
  /** True when the code comes from sign-up, so the welcome follows it. */
  recoveryCodeAfterSignUp: boolean;
  bootstrap: () => Promise<void>;
  login: (identifier: string, password: string) => Promise<boolean>;
  register: (input: {
    username: string;
    displayName: string;
    email: string;
    password: string;
    inviteCode?: string;
  }) => Promise<boolean>;
  resetPassword: (
    identifier: string,
    recoveryCode: string,
    newPassword: string,
  ) => Promise<boolean>;
  /** Closes the code dialog; after sign-up the welcome dialog opens next. */
  dismissRecoveryCode: () => void;
  logout: () => Promise<void>;
  /** The server ended this session (sign-out all, ban or password reset). */
  sessionEnded: () => void;
  /** After a profile change, so the shell shows the new name and avatar. */
  refreshUser: () => Promise<void>;
  clearError: () => void;
}

async function applySession(session: AuthResponse) {
  setAccessToken(session.accessToken);
  useChatStore
    .getState()
    .startSession(session.user.id, session.accessToken, () =>
      useAuthStore.getState().sessionEnded(),
    );
  // A browser can hold a push device from a previous account. The sign-in
  // request already released the old server row; this drops the device itself.
  await usePushStore.getState().attachAccount(session.user.id);
}

/** This browser's push endpoint, sent on sign-in so an old account's row is removed. */
async function devicePushEndpoint(): Promise<string | undefined> {
  try {
    const subscription = await currentPushSubscription();
    return subscription?.endpoint;
  } catch {
    return undefined;
  }
}

export const useAuthStore = create<AuthState>((set, get) => ({
  status: 'booting',
  user: null,
  pending: false,
  error: null,
  recoveryCode: null,
  recoveryCodeAfterSignUp: false,

  clearError: () => set({ error: null }),

  bootstrap: async () => {
    try {
      const session = await refreshSession();
      if (session) {
        await applySession(session);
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
      const pushEndpoint = await devicePushEndpoint();
      const session = await api.post<AuthResponse>('/v1/auth/login', {
        identifier,
        password,
        ...(pushEndpoint ? { pushEndpoint } : {}),
      });
      await applySession(session);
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
      const pushEndpoint = await devicePushEndpoint();
      const session = await api.post<AuthRecoveryResponse>('/v1/auth/register', {
        ...input,
        ...(pushEndpoint ? { pushEndpoint } : {}),
      });
      await applySession(session);
      // The recovery code shows first; closing it sets the welcome flag.
      set({
        status: 'authenticated',
        user: session.user,
        pending: false,
        recoveryCode: session.recoveryCode,
        recoveryCodeAfterSignUp: true,
      });
      return true;
    } catch (error) {
      set({
        pending: false,
        error: error instanceof ApiError ? error.message : 'Could not reach the gate',
      });
      return false;
    }
  },

  resetPassword: async (identifier, recoveryCode, newPassword) => {
    set({ pending: true, error: null });
    try {
      const pushEndpoint = await devicePushEndpoint();
      const session = await api.post<AuthRecoveryResponse>('/v1/auth/reset-password', {
        identifier,
        recoveryCode,
        newPassword,
        ...(pushEndpoint ? { pushEndpoint } : {}),
      });
      await applySession(session);
      set({
        status: 'authenticated',
        user: session.user,
        pending: false,
        recoveryCode: session.recoveryCode,
        recoveryCodeAfterSignUp: false,
      });
      return true;
    } catch (error) {
      set({
        pending: false,
        error: error instanceof ApiError ? error.message : 'Could not reach the gate',
      });
      return false;
    }
  },

  dismissRecoveryCode: () => {
    const { recoveryCodeAfterSignUp, user } = get();
    // A new account sees the welcome once; the flag clears on dismiss or action.
    if (recoveryCodeAfterSignUp && user) markWelcomePending(user.id);
    set({ recoveryCode: null, recoveryCodeAfterSignUp: false });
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
    set({ status: 'anonymous', user: null, recoveryCode: null, recoveryCodeAfterSignUp: false });
  },

  sessionEnded: () => {
    useChatStore.getState().reset();
    useSearchStore.getState().reset();
    useSettingsStore.getState().reset();
    usePushStore.getState().reset();
    setAccessToken(null);
    set({
      status: 'anonymous',
      user: null,
      recoveryCode: null,
      recoveryCodeAfterSignUp: false,
      error: 'Your session has ended. Sign in again.',
    });
  },

  refreshUser: async () => {
    const { user } = await api.get<{ user: AuthUserDTO }>('/v1/auth/me');
    set({ user });
  },
}));
