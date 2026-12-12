import { describe, expect, it } from 'vitest';
import { inQuietHours, localMinutes } from '../src/lib/quiet-hours';

const at = (iso: string) => new Date(iso);

describe('quiet hours', () => {
  it('covers a window inside one day', () => {
    expect(inQuietHours('09:00', '17:00', at('2026-05-04T09:00:00Z'))).toBe(true);
    expect(inQuietHours('09:00', '17:00', at('2026-05-04T16:59:00Z'))).toBe(true);
    // The end is outside, so a send at 17:00 goes out.
    expect(inQuietHours('09:00', '17:00', at('2026-05-04T17:00:00Z'))).toBe(false);
    expect(inQuietHours('09:00', '17:00', at('2026-05-04T08:59:00Z'))).toBe(false);
  });

  it('covers a window that crosses midnight', () => {
    expect(inQuietHours('22:00', '07:00', at('2026-05-04T23:30:00Z'))).toBe(true);
    expect(inQuietHours('22:00', '07:00', at('2026-05-05T06:59:00Z'))).toBe(true);
    expect(inQuietHours('22:00', '07:00', at('2026-05-05T07:00:00Z'))).toBe(false);
    expect(inQuietHours('22:00', '07:00', at('2026-05-04T12:00:00Z'))).toBe(false);
  });

  it('reads the window on the account clock, not on UTC', () => {
    // 22:30 UTC is 07:30 the next morning in Tokyo.
    const lateUtc = at('2026-05-04T22:30:00Z');
    expect(inQuietHours('07:00', '09:00', lateUtc, 'Asia/Tokyo')).toBe(true);
    expect(inQuietHours('07:00', '09:00', lateUtc)).toBe(false);

    // And 00:30 UTC is already 09:30 there, past the end of the window.
    expect(inQuietHours('07:00', '09:00', at('2026-05-04T00:30:00Z'), 'Asia/Tokyo')).toBe(
      false,
    );

    // A half-hour zone keeps its offset.
    expect(localMinutes(at('2026-05-04T00:30:00Z'), 'Asia/Kolkata')).toBe(6 * 60);

    // An unknown zone falls back to UTC instead of throwing.
    expect(inQuietHours('22:00', '23:00', lateUtc, 'Nowhere/Nothing')).toBe(true);
  });

  it('treats a missing, equal or malformed pair as no quiet hours', () => {
    const noon = at('2026-05-04T12:00:00Z');
    expect(inQuietHours(null, '07:00', noon)).toBe(false);
    expect(inQuietHours('22:00', null, noon)).toBe(false);
    expect(inQuietHours('10:00', '10:00', noon)).toBe(false);
    expect(inQuietHours('late', '07:00', noon)).toBe(false);
    expect(inQuietHours('25:00', '07:00', noon)).toBe(false);
  });
});
