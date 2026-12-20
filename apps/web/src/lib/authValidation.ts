export interface FieldErrors {
  identifier?: string;
  username?: string;
  displayName?: string;
  email?: string;
  password?: string;
}

export type FieldName = keyof FieldErrors;

export const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,32}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

  if (!input.password) {
    errors.password = 'Choose a password.';
  } else if (input.password.length < 10) {
    errors.password = 'Use at least 10 characters.';
  } else if (input.password.length > 128) {
    errors.password = 'Use at most 128 characters.';
  }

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
  if (/already registered/i.test(message)) {
    return 'That username or email is already in use. Try another, or sign in.';
  }
  if (/too many|rate/i.test(message)) {
    return 'Too many attempts. Wait a minute and try again.';
  }
  return message;
}
