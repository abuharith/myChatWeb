import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WIDE_LAYOUT_QUERY, matchesWideLayout } from './layout';

const tailwindConfig = readFileSync(
  resolve(__dirname, '..', '..', 'tailwind.config.ts'),
  'utf8',
);

describe('shell layout breakpoint', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('requires both width and height, matching the Tailwind md screen', () => {
    expect(WIDE_LAYOUT_QUERY).toBe('(min-width: 768px) and (min-height: 500px)');
    expect(tailwindConfig).toContain(`raw: '${WIDE_LAYOUT_QUERY}'`);
    // The default md screen is width-only and would turn landscape phones into
    // the three-pane layout.
    expect(tailwindConfig).not.toMatch(/\bmd:\s*'768px'/);
  });

  it('reads the media query result', () => {
    const matchMedia = vi.fn().mockReturnValue({ matches: true });
    vi.stubGlobal('window', { matchMedia });
    expect(matchesWideLayout()).toBe(true);
    expect(matchMedia).toHaveBeenCalledWith(WIDE_LAYOUT_QUERY);
  });

  it('is false without matchMedia or when the query does not match', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    expect(matchesWideLayout()).toBe(false);
    vi.stubGlobal('window', {});
    expect(matchesWideLayout()).toBe(false);
    vi.stubGlobal('window', undefined);
    expect(matchesWideLayout()).toBe(false);
  });
});
