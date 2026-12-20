import { describe, expect, it } from 'vitest';
import { formatElapsed, previewOf } from './format';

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

describe('previewOf', () => {
  it('names calls in words instead of a bare "Call"', () => {
    expect(previewOf(null, 'CALL', false, { kind: 'VIDEO', status: 'ENDED', durationSeconds: 35 })).toBe(
      'Video call · 35s',
    );
    expect(previewOf(null, 'CALL', true, { kind: 'AUDIO', status: 'MISSED', durationSeconds: null })).toBe(
      'Missed call',
    );
    expect(previewOf(null, 'CALL', false, null)).toBe('Audio call');
  });

  it('keeps the other previews', () => {
    expect(previewOf(null, 'VOICE', false)).toBe('Voice message');
    expect(previewOf('hi', 'TEXT', true)).toBe('You: hi');
    expect(previewOf(null, 'TEXT', false)).toBe('Message');
  });
});
