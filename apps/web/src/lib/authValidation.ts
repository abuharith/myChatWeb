import { isRecoveryCode } from '@voidlink/shared';

export interface FieldErrors {
  identifier?: string;
  username?: string;
  displayName?: string;
  email?: string;
  password?: string;
  recoveryCode?: string;
  newPassword?: string;
}

export type FieldName = keyof FieldErrors;

export const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,32}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function passwordProblem(value: string, empty: string): string | undefined {
  if (!value) return empty;
  if (value.length < 10) return 'Use at least 10 characters.';
  if (value.length > 128) return 'Use at most 128 characters.';
  return undefined;
}

export function validateLogin(input: { identifier: string; password: string }): FieldErrors {
  const errors: FieldErrors = {};
  if (!input.identifier.trim()) errors.identifier = 'Enter your username or email.';
  if (!input.password) errors.password = 'Enter your password.';
  return errors;
}

export function validateRegister(input: {
  username: string;
  displayName: string;
  email: string;
  password: string;
}): FieldErrors {
  const errors: FieldErrors = {};
  const username = input.username.trim();
  if (!username) {
    errors.username = 'Choose a username.';
  } else if (!USERNAME_PATTERN.test(username)) {
    errors.username = 'Use 3 to 32 letters, numbers or underscores.';
  }

  if (!input.displayName.trim()) {
    errors.displayName = 'Enter the name other people will see.';
  }

  const email = input.email.trim();
  if (!email) {
    errors.email = 'Enter your email address.';
  } else if (!EMAIL_PATTERN.test(email)) {
    errors.email = 'Enter a valid email address, such as name@example.com.';
  }

  const password = passwordProblem(input.password, 'Choose a password.');
  if (password) errors.password = password;

  // The invite code is not checked here: a blank field is sent without a code
  // and the server decides (the first account on an empty server needs none).
  return errors;
}

/** Forgot password: a saved code and a new password, with the username or email. */
export function validateReset(input: {
  identifier: string;
  recoveryCode: string;
  newPassword: string;
}): FieldErrors {
  const errors: FieldErrors = {};
  if (!input.identifier.trim()) {
    errors.identifier = 'Enter your username or email.';
  }

  const code = input.recoveryCode.trim();
  if (!code) {
    errors.recoveryCode = 'Enter your recovery code.';
  } else if (!isRecoveryCode(code)) {
    errors.recoveryCode = 'A recovery code has 16 letters and numbers. Check the code and try again.';
  }

  const password = passwordProblem(input.newPassword, 'Choose a new password.');
  if (password) errors.newPassword = password;

  return errors;
}

/** The first field with an error, in the order it appears on the form. */
export function firstErrorField(
  errors: FieldErrors,
  order: readonly FieldName[],
): FieldName | null {
  for (const field of order) {
    if (errors[field]) return field;
  }
  return null;
}

/** Replace server wording with a sentence a person can act on. */
export function friendlyAuthError(message: string | null): string | null {
  if (!message) return null;
  if (/invalid credentials/i.test(message)) {
    return 'That username or password is not correct. Check both and try again.';
  }
  if (/recovery code/i.test(message)) {
    return 'That username or recovery code is not correct. Check both and try again.';
  }
  if (/already registered/i.test(message)) {
    return 'That username or email is already in use. Try another, or sign in.';
  }
  if (/too many|rate/i.test(message)) {
    return 'Too many attempts. Wait a minute and try again.';
  }
  return message;
}
