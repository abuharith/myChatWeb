// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuthScreen } from './AuthScreen';
import { useAuthStore } from '../store/auth';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

describe('auth screen', () => {
  beforeEach(() => {
    useAuthStore.setState({ pending: false, error: null });
  });

  afterEach(() => {
    cleanup();
  });

  it('uses plain labels and shows field errors, moving focus to the first invalid field', async () => {
    render(React.createElement(AuthScreen));

    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(screen.getByLabelText('Display name')).toBeTruthy());
    expect(screen.getByLabelText('Username')).toBeTruthy();
    expect(screen.getByLabelText('Email')).toBeTruthy();
    expect(screen.getByLabelText('Password')).toBeTruthy();

    fireEvent.click(screen.getAllByRole('button', { name: 'Create account' }).at(-1)!);

    expect(screen.getByText('Choose a username.')).toBeTruthy();
    expect(screen.getByText('Enter your email address.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Username'));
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
});
