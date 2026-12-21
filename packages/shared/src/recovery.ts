/**
 * One-time recovery codes: 16 characters shown in four groups of four.
 * The alphabet leaves out I, O, 0 and 1 so a code copied by hand or read
 * aloud is less easy to mix up.
 */
export const RECOVERY_CODE_LENGTH = 16;
export const RECOVERY_CODE_GROUP = 4;
export const RECOVERY_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Accepts lower case, spaces or missing dashes; returns the bare upper-case code. */
export function normalizeRecoveryCode(value: string): string {
  return value.toUpperCase().replace(/[\s-]+/g, '');
}

export function isRecoveryCode(value: string): boolean {
  const bare = normalizeRecoveryCode(value);
  if (bare.length !== RECOVERY_CODE_LENGTH) return false;
  for (const character of bare) {
    if (!RECOVERY_CODE_ALPHABET.includes(character)) return false;
  }
  return true;
}

/** Adds the dashes a person sees: ABCD-EFGH-JKLM-NPQR. */
export function formatRecoveryCode(value: string): string {
  const bare = normalizeRecoveryCode(value);
  const groups: string[] = [];
  for (let index = 0; index < bare.length; index += RECOVERY_CODE_GROUP) {
    groups.push(bare.slice(index, index + RECOVERY_CODE_GROUP));
  }
  return groups.join('-');
}
