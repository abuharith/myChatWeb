/**
 * One-time welcome after registration. The flag is per account and lives on
 * this device, so a reload before dismissing the dialog shows it again, and an
 * account that already passed it never sees it twice.
 */
const KEY_PREFIX = 'voidlink:welcome:';

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function isWelcomePending(userId: string): boolean {
  try {
    return storage()?.getItem(KEY_PREFIX + userId) === 'pending';
  } catch {
    return false;
  }
}

export function markWelcomePending(userId: string): void {
  try {
    storage()?.setItem(KEY_PREFIX + userId, 'pending');
  } catch {
    // storage may be unavailable (private mode); the app still works without it
  }
}

export function clearWelcomePending(userId: string): void {
  try {
    storage()?.removeItem(KEY_PREFIX + userId);
  } catch {
    // ignore
  }
}
