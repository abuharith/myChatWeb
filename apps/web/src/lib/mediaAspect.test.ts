import { describe, expect, it } from 'vitest';
import { MAX_MEDIA_ASPECT, MIN_MEDIA_ASPECT, mediaAspect } from './mediaAspect';

describe('media bubble aspect ratio', () => {
  it('uses the stored size when both sides are known', () => {
    expect(mediaAspect(1600, 1200, 16 / 9)).toBeCloseTo(4 / 3);
    expect(mediaAspect(1080, 1080, 4 / 3)).toBe(1);
  });

  it('falls back when the size is missing or zero', () => {
    expect(mediaAspect(null, 900, 16 / 9)).toBeCloseTo(16 / 9);
    expect(mediaAspect(1200, null, 4 / 3)).toBeCloseTo(4 / 3);
    expect(mediaAspect(0, 0, 4 / 3)).toBeCloseTo(4 / 3);
  });

  it('clamps tall and wide media so the bubble keeps a fixed, readable shape', () => {
    expect(mediaAspect(1080, 2400, 4 / 3)).toBe(MIN_MEDIA_ASPECT);
    expect(mediaAspect(4000, 1000, 4 / 3)).toBe(MAX_MEDIA_ASPECT);
  });
});
