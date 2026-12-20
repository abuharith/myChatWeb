import { describe, expect, it } from 'vitest';
import {
  firstErrorField,
  friendlyAuthError,
  validateLogin,
  validateRegister,
} from './authValidation';

describe('auth validation', () => {
  it('asks for both fields on sign in', () => {
    const errors = validateLogin({ identifier: '  ', password: '' });
    expect(errors).toEqual({
      identifier: 'Enter your username or email.',
      password: 'Enter your password.',
    });
    expect(firstErrorField(errors, ['identifier', 'password'])).toBe('identifier');
  });

  it('accepts a complete sign in', () => {
    expect(validateLogin({ identifier: 'ashka', password: 'a-long-password' })).toEqual({});
  });

  it('checks username, name, email and password on registration', () => {
    expect(validateRegister({ username: 'a', displayName: '', email: 'nope', password: 'short' })).toEqual({
      username: 'Use 3 to 32 letters, numbers or underscores.',
      displayName: 'Enter the name other people will see.',
      email: 'Enter a valid email address, such as name@example.com.',
      password: 'Use at least 10 characters.',
    });
    expect(
      validateRegister({
        username: 'aria_vale',
        displayName: 'Aria Vale',
        email: 'aria@example.com',
        password: 'a-long-enough-password',
      }),
    ).toEqual({});
  });

  it('finds the first invalid field in form order', () => {
    const errors = validateRegister({
      username: 'aria_vale',
      displayName: 'Aria Vale',
      email: 'aria@example.com',
      password: '',
    });
    expect(
      firstErrorField(errors, ['username', 'displayName', 'email', 'password']),
    ).toBe('password');
    expect(firstErrorField({}, ['username', 'password'])).toBeNull();
  });

  it('turns server wording into plain sentences', () => {
    expect(friendlyAuthError('Invalid credentials')).toBe(
      'That username or password is not correct. Check both and try again.',
    );
    expect(friendlyAuthError('That email or username is already registered')).toBe(
      'That username or email is already in use. Try another, or sign in.',
    );
    expect(friendlyAuthError('Too many requests')).toBe(
      'Too many attempts. Wait a minute and try again.',
    );
    expect(friendlyAuthError(null)).toBeNull();
  });
});
