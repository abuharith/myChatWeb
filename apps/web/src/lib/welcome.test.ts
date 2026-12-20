// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { clearWelcomePending, isWelcomePending, markWelcomePending } from './welcome';

describe('welcome flag', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shows once per account until it is cleared', () => {
    expect(isWelcomePending('u1')).toBe(false);
    markWelcomePending('u1');
    expect(isWelcomePending('u1')).toBe(true);
    // Another account on the same device is not affected.
    expect(isWelcomePending('u2')).toBe(false);

    clearWelcomePending('u1');
    expect(isWelcomePending('u1')).toBe(false);
  });
});
