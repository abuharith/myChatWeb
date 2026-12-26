// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthRecoveryResponse } from '@voidlink/shared';

const apiPost = vi.hoisted(() => vi.fn());
const setAccessToken = vi.hoisted(() => vi.fn());
const refreshSession = vi.hoisted(() => vi.fn());
const startSession = vi.hoisted(() => vi.fn());
const currentPushSubscription = vi.hoisted(() => vi.fn());
const attachAccount = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

const { MockApiError } = vi.hoisted(() => {
  class MockApiError extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      message: string,
    ) {
      super(message);
      this.name = 'ApiError';
    }
  }
  return { MockApiError };
});

vi.mock('../lib/api', () => ({
  api: { get: vi.fn(), post: apiPost, patch: vi.fn(), delete: vi.fn() },
  ApiError: MockApiError,
  setAccessToken,
  refreshSession,
}));

vi.mock('../lib/socket', () => ({ disconnectRealtime: vi.fn() }));

vi.mock('./chat', () => ({
  useChatStore: { getState: () => ({ startSession, reset: vi.fn() }) },
}));
vi.mock('./search', () => ({ useSearchStore: { getState: () => ({ reset: vi.fn() }) } }));
vi.mock('./settings', () => ({ useSettingsStore: { getState: () => ({ reset: vi.fn() }) } }));
vi.mock('../lib/push', () => ({ currentPushSubscription }));
vi.mock('./push', () => ({
  usePushStore: {
    getState: () => ({
      detach: vi.fn().mockResolvedValue(undefined),
      attachAccount,
      reset: vi.fn(),
    }),
  },
}));

import { useAuthStore } from './auth';
import { isWelcomePending } from '../lib/welcome';

function response(code: string): AuthRecoveryResponse {
  return {
    user: {
      id: 'u1',
      username: 'aria_vale',
      displayName: 'Aria Vale',
      email: 'aria@example.com',
      avatarUrl: null,
      role: 'USER',
    },
    accessToken: 'access-token',
    recoveryCode: code,
  };
}

describe('auth store account recovery', () => {
  beforeEach(() => {
    localStorage.clear();
    useAuthStore.setState({
      status: 'anonymous',
      user: null,
      pending: false,
      error: null,
      recoveryCode: null,
      recoveryCodeAfterSignUp: false,
    });
    apiPost.mockReset();
    setAccessToken.mockReset();
    startSession.mockReset();
    currentPushSubscription.mockReset();
    currentPushSubscription.mockResolvedValue(null);
    attachAccount.mockClear();
  });

  it('names this browser push endpoint on login so an old account row is released', async () => {
    currentPushSubscription.mockResolvedValue({ endpoint: 'https://push.example.test/device' });
    apiPost.mockResolvedValue({
      user: response('unused').user,
      accessToken: 'access-token',
    });

    const ok = await useAuthStore.getState().login('aria_vale', 'a-long-enough-password');

    expect(ok).toBe(true);
    expect(apiPost).toHaveBeenCalledWith('/v1/auth/login', {
      identifier: 'aria_vale',
      password: 'a-long-enough-password',
      pushEndpoint: 'https://push.example.test/device',
    });
    expect(attachAccount).toHaveBeenCalledWith('u1');
  });

  it('sends no push endpoint on login when the browser has no subscription', async () => {
    apiPost.mockResolvedValue({
      user: response('unused').user,
      accessToken: 'access-token',
    });

    const ok = await useAuthStore.getState().login('aria_vale', 'a-long-enough-password');

    expect(ok).toBe(true);
    expect(apiPost).toHaveBeenCalledWith('/v1/auth/login', {
      identifier: 'aria_vale',
      password: 'a-long-enough-password',
    });
  });

  it('keeps the new code from sign-up and opens the welcome after it closes', async () => {
    apiPost.mockResolvedValue(response('ABCD-EFGH-JKLM-NPQR'));

    const ok = await useAuthStore.getState().register({
      username: 'aria_vale',
      displayName: 'Aria Vale',
      email: 'aria@example.com',
      password: 'a-long-enough-password',
    });

    expect(ok).toBe(true);
    expect(apiPost).toHaveBeenCalledWith('/v1/auth/register', expect.any(Object));
    let state = useAuthStore.getState();
    expect(state.status).toBe('authenticated');
    expect(state.recoveryCode).toBe('ABCD-EFGH-JKLM-NPQR');
    expect(state.recoveryCodeAfterSignUp).toBe(true);
    expect(isWelcomePending('u1')).toBe(false);

    state.dismissRecoveryCode();
    state = useAuthStore.getState();
    expect(state.recoveryCode).toBeNull();
    expect(state.recoveryCodeAfterSignUp).toBe(false);
    expect(isWelcomePending('u1')).toBe(true);
  });

  it('resets the password with the code and shows the next code without a welcome', async () => {
    apiPost.mockResolvedValue(response('WXYZ-2345-6789-ABCD'));

    const ok = await useAuthStore
      .getState()
      .resetPassword('aria_vale', 'ABCD-EFGH-JKLM-NPQR', 'a-new-long-password');

    expect(ok).toBe(true);
    expect(apiPost).toHaveBeenCalledWith('/v1/auth/reset-password', {
      identifier: 'aria_vale',
      recoveryCode: 'ABCD-EFGH-JKLM-NPQR',
      newPassword: 'a-new-long-password',
    });
    let state = useAuthStore.getState();
    expect(state.status).toBe('authenticated');
    expect(state.recoveryCode).toBe('WXYZ-2345-6789-ABCD');
    expect(state.recoveryCodeAfterSignUp).toBe(false);

    state.dismissRecoveryCode();
    state = useAuthStore.getState();
    expect(state.recoveryCode).toBeNull();
    expect(isWelcomePending('u1')).toBe(false);
  });

  it('keeps the plain server sentence when a reset is refused', async () => {
    apiPost.mockRejectedValue(
      new MockApiError(401, 'UNAUTHORIZED', 'That username or recovery code is not correct'),
    );

    const ok = await useAuthStore
      .getState()
      .resetPassword('aria_vale', 'AAAA-BBBB-CCCC-DDDD', 'a-new-long-password');

    expect(ok).toBe(false);
    const state = useAuthStore.getState();
    expect(state.status).toBe('anonymous');
    expect(state.error).toBe('That username or recovery code is not correct');
  });
});
