import { describe, expect, it } from 'vitest';
import { formatElapsed } from './format';

describe('formatElapsed', () => {
  it('formats call timer text in seconds, minutes and hours', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(7)).toBe('0:07');
    expect(formatElapsed(65)).toBe('1:05');
    expect(formatElapsed(3725)).toBe('1:02:05');
  });

  it('never renders a negative or fractional timer', () => {
    expect(formatElapsed(-4)).toBe('0:00');
    expect(formatElapsed(59.9)).toBe('0:59');
  });
});
