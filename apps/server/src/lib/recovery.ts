import { randomInt } from 'node:crypto';
import {
  formatRecoveryCode,
  RECOVERY_CODE_ALPHABET,
  RECOVERY_CODE_LENGTH,
} from '@voidlink/shared';

/**
 * A fresh one-time recovery code, e.g. `K7QM-2XPD-...`. It is shown once and
 * stored only as a hash, so the server can never show it again.
 */
export function generateRecoveryCode(): string {
  let bare = '';
  for (let index = 0; index < RECOVERY_CODE_LENGTH; index += 1) {
    bare += RECOVERY_CODE_ALPHABET[randomInt(RECOVERY_CODE_ALPHABET.length)];
  }
  return formatRecoveryCode(bare);
}
