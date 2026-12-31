// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuthScreen } from './AuthScreen';
import { useAuthStore } from '../store/auth';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const realResetPassword = useAuthStore.getState().resetPassword;

describe('auth screen', () => {
  beforeEach(() => {
    useAuthStore.setState({ pending: false, error: null, resetPassword: realResetPassword });
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    cleanup();
    window.history.replaceState(null, '', '/');
  });

  it('uses plain labels and shows field errors, moving focus to the first invalid field', async () => {
    render(React.createElement(AuthScreen));

    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(screen.getByLabelText('Display name')).toBeTruthy());
    expect(screen.getByLabelText('Username')).toBeTruthy();
    expect(screen.getByLabelText('Email')).toBeTruthy();
    expect(screen.getByLabelText('Password')).toBeTruthy();
    expect(screen.getByLabelText('Invite code')).toBeTruthy();

    fireEvent.click(screen.getAllByRole('button', { name: 'Create account' }).at(-1)!);

    expect(screen.getByText('Choose a username.')).toBeTruthy();
    expect(screen.getByText('Enter your email address.')).toBeTruthy();
    expect(screen.queryByText('Enter your invite code.')).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText('Username'));
  });

  it('submits registration without a blank invite code so the server can decide', async () => {
    const register = vi.fn().mockResolvedValue(true);
    useAuthStore.setState({ register });
    render(React.createElement(AuthScreen));

    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(screen.getByLabelText('Display name')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'first_owner' } });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'First Owner' } });
    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'owner@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'a-long-enough-password' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Create account' }).at(-1)!);

    await waitFor(() =>
      expect(register).toHaveBeenCalledWith({
        username: 'first_owner',
        displayName: 'First Owner',
        email: 'owner@example.com',
        password: 'a-long-enough-password',
      }),
    );
    expect(register.mock.calls[0]![0]).not.toHaveProperty('inviteCode');
  });

  it('opens registration from an invite link, prefills the code and hides it from the URL', async () => {
    window.history.replaceState(null, '', '/?invite=PREFILL123');
    const register = vi.fn().mockResolvedValue(true);
    useAuthStore.setState({ register });
    render(React.createElement(AuthScreen));

    expect(screen.getByRole('heading', { name: 'Create your account' })).toBeTruthy();
    expect((screen.getByLabelText('Invite code') as HTMLInputElement).value).toBe('PREFILL123');
    await waitFor(() => expect(window.location.search).toBe(''));

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'aria_vale' } });
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Aria Vale' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'aria@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'a-long-enough-password' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Create account' }).at(-1)!);

    await waitFor(() =>
      expect(register).toHaveBeenCalledWith({
        username: 'aria_vale',
        displayName: 'Aria Vale',
        email: 'aria@example.com',
        password: 'a-long-enough-password',
        inviteCode: 'PREFILL123',
      }),
    );
  });

  it('validates a field on blur and toggles password visibility', () => {
    render(React.createElement(AuthScreen));

    const identifier = screen.getByLabelText('Username or email');
    fireEvent.blur(identifier);
    expect(screen.getByText('Enter your username or email.')).toBeTruthy();

    const password = screen.getByLabelText('Password');
    expect(password.getAttribute('type')).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password.getAttribute('type')).toBe('text');
    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(password.getAttribute('type')).toBe('password');
  });

  it('replaces the server error with a plain sentence in a focused alert', () => {
    useAuthStore.setState({ error: 'Invalid credentials' });
    render(React.createElement(AuthScreen));

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('That username or password is not correct.');
    expect(document.activeElement).toBe(alert);
  });

  it('opens the reset form from Forgot password and checks its fields', async () => {
    render(React.createElement(AuthScreen));

    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    await waitFor(() => expect(screen.getByLabelText('Recovery code')).toBeTruthy());
    expect(screen.getByLabelText('Username or email')).toBeTruthy();
    expect(screen.getByLabelText('New password')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    expect(screen.getByText('Enter your recovery code.')).toBeTruthy();
    expect(screen.getByText('Choose a new password.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Username or email'));

    fireEvent.change(screen.getByLabelText('Recovery code'), { target: { value: 'nope' } });
    fireEvent.blur(screen.getByLabelText('Recovery code'));
    expect(
      screen.getByText('A recovery code has 16 letters and numbers. Check the code and try again.'),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeTruthy());
    await waitFor(() => expect(screen.queryByLabelText('Recovery code')).toBeNull());
  });

  it('sends the username, code and new password to the store', async () => {
    const resetPassword = vi.fn().mockResolvedValue(true);
    useAuthStore.setState({ resetPassword });
    render(React.createElement(AuthScreen));

    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    await waitFor(() => expect(screen.getByLabelText('Recovery code')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Username or email'), { target: { value: ' ashka ' } });
    fireEvent.change(screen.getByLabelText('Recovery code'), {
      target: { value: ' ABCD-EFGH-JKLM-NPQR ' },
    });
    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: 'a-long-enough-password' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));

    await waitFor(() =>
      expect(resetPassword).toHaveBeenCalledWith(
        'ashka',
        'ABCD-EFGH-JKLM-NPQR',
        'a-long-enough-password',
      ),
    );
  });

  it('shows a plain sentence when the recovery code is refused', async () => {
    const resetPassword = vi.fn().mockImplementation(async () => {
      useAuthStore.setState({ error: 'That username or recovery code is not correct' });
      return false;
    });
    useAuthStore.setState({ resetPassword });
    render(React.createElement(AuthScreen));
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    await waitFor(() => expect(screen.getByLabelText('Recovery code')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Username or email'), { target: { value: 'ashka' } });
    fireEvent.change(screen.getByLabelText('Recovery code'), {
      target: { value: 'AAAA-BBBB-CCCC-DDDD' },
    });
    fireEvent.change(screen.getByLabelText('New password'), {
      target: { value: 'a-long-enough-password' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(
      'That username or recovery code is not correct. Check both and try again.',
    );
    expect(document.activeElement).toBe(alert);
  });
});
