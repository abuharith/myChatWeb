import { describe, expect, it } from 'vitest';
import { zoneSyncPatch } from './deviceZone';

const window = { dndStartsAt: '22:00', dndEndsAt: '07:00', timeZone: 'America/New_York' };

describe('quiet-hours zone sync', () => {
  it('moves the zone when the device zone changed', () => {
    expect(zoneSyncPatch(window, 'Asia/Tokyo')).toEqual({ timeZone: 'Asia/Tokyo' });
  });

  it('sends only the zone, so the saved window stays as set', () => {
    const patch = zoneSyncPatch(window, 'Asia/Tokyo');

    expect(patch).toEqual({ timeZone: 'Asia/Tokyo' });
    expect(Object.keys(patch ?? {})).toEqual(['timeZone']);
    expect(window.dndStartsAt).toBe('22:00');
    expect(window.dndEndsAt).toBe('07:00');
  });

  it('writes when the saved zone is missing', () => {
    expect(zoneSyncPatch({ ...window, timeZone: null }, 'Europe/Berlin')).toEqual({
      timeZone: 'Europe/Berlin',
    });
  });

  it('writes nothing when the zones already match', () => {
    expect(zoneSyncPatch(window, 'America/New_York')).toBeNull();
  });

  it('writes nothing when quiet hours are off or the zone is unknown', () => {
    expect(zoneSyncPatch({ ...window, dndStartsAt: null }, 'Asia/Tokyo')).toBeNull();
    expect(zoneSyncPatch({ ...window, dndEndsAt: null }, 'Asia/Tokyo')).toBeNull();
    expect(zoneSyncPatch(window, null)).toBeNull();
    expect(zoneSyncPatch(null, 'Asia/Tokyo')).toBeNull();
  });
});
