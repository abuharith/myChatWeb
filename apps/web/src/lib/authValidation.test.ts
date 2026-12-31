import { describe, expect, it } from 'vitest';
import {
  firstErrorField,
  friendlyAuthError,
  validateLogin,
  validateRegister,
  validateReset,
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

  it('checks username, name, email, password and invite code on registration', () => {
    expect(validateRegister({ username: 'a', displayName: '', email: 'nope', password: 'short' })).toEqual({
      username: 'Use 3 to 32 letters, numbers or underscores.',
      displayName: 'Enter the name other people will see.',
      email: 'Enter a valid email address, such as name@example.com.',
      password: 'Use at least 10 characters.',
      inviteCode: 'Enter your invite code.',
    });
    expect(
      validateRegister({
        username: 'aria_vale',
        displayName: 'Aria Vale',
        email: 'aria@example.com',
        password: 'a-long-enough-password',
        inviteCode: 'ABCDEFGHIJKLMNOP',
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

  it('checks the username, the recovery code and the new password on a reset', () => {
    expect(validateReset({ identifier: ' ', recoveryCode: '', newPassword: '' })).toEqual({
      identifier: 'Enter your username or email.',
      recoveryCode: 'Enter your recovery code.',
      newPassword: 'Choose a new password.',
    });
    expect(
      validateReset({ identifier: 'ashka', recoveryCode: 'nope', newPassword: 'short' }).recoveryCode,
    ).toBe('A recovery code has 16 letters and numbers. Check the code and try again.');
    expect(
      validateReset({
        identifier: 'ashka',
        recoveryCode: 'abcd-efgh-jklm-npqr',
        newPassword: 'a-long-enough-password',
      }),
    ).toEqual({});
  });

  it('turns server wording into plain sentences', () => {
    expect(friendlyAuthError('Invalid credentials')).toBe(
      'That username or password is not correct. Check both and try again.',
    );
    expect(friendlyAuthError('That email or username is already registered')).toBe(
      'That username or email is already in use. Try another, or sign in.',
    );
    expect(friendlyAuthError('That username or recovery code is not correct')).toBe(
      'That username or recovery code is not correct. Check both and try again.',
    );
    expect(friendlyAuthError('Too many requests')).toBe(
      'Too many attempts. Wait a minute and try again.',
    );
    expect(friendlyAuthError(null)).toBeNull();
  });
});
