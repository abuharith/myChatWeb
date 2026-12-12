import { describe, expect, it } from 'vitest';
import { inQuietHours } from '../src/lib/quiet-hours';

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

  it('treats a missing, equal or malformed pair as no quiet hours', () => {
    const noon = at('2026-05-04T12:00:00Z');
    expect(inQuietHours(null, '07:00', noon)).toBe(false);
    expect(inQuietHours('22:00', null, noon)).toBe(false);
    expect(inQuietHours('10:00', '10:00', noon)).toBe(false);
    expect(inQuietHours('late', '07:00', noon)).toBe(false);
    expect(inQuietHours('25:00', '07:00', noon)).toBe(false);
  });
});
