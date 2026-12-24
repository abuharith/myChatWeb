import { describe, expect, it } from 'vitest';
import {
  COMPACT_CALL_QUERY,
  GROUP_GRID_COLUMNS,
  SHORT_CALL_QUERY,
  groupCallRows,
  groupCallSpan,
  groupCallSpans,
} from './callGrid';

describe('group call grid plan (WP-P3)', () => {
  it('uses a portrait phone query and a short-viewport query', () => {
    expect(COMPACT_CALL_QUERY).toBe('(max-width: 767.98px) and (orientation: portrait)');
    expect(SHORT_CALL_QUERY).toBe('(max-height: 499.98px)');
  });

  it('adapts 1, 2, 3–4 and 5–9 tiles without an empty cell on the wide layout', () => {
    expect(groupCallRows(1, 'wide')).toEqual([1]);
    expect(groupCallRows(2, 'wide')).toEqual([2]);
    expect(groupCallRows(3, 'wide')).toEqual([2, 1]);
    expect(groupCallRows(4, 'wide')).toEqual([2, 2]);
    expect(groupCallRows(5, 'wide')).toEqual([3, 2]);
    expect(groupCallRows(6, 'wide')).toEqual([3, 3]);
    expect(groupCallRows(7, 'wide')).toEqual([3, 2, 2]);
    // Eight tiles are 3 + 3 + 2, not a 3×3 grid with one hole.
    expect(groupCallRows(8, 'wide')).toEqual([3, 3, 2]);
    expect(groupCallRows(9, 'wide')).toEqual([3, 3, 3]);
  });

  it('stacks in two columns on a portrait phone', () => {
    expect(groupCallRows(1, 'compact')).toEqual([1]);
    expect(groupCallRows(2, 'compact')).toEqual([1, 1]);
    expect(groupCallRows(3, 'compact')).toEqual([2, 1]);
    expect(groupCallRows(4, 'compact')).toEqual([2, 2]);
    expect(groupCallRows(6, 'compact')).toEqual([2, 2, 2]);
    expect(groupCallRows(8, 'compact')).toEqual([2, 2, 2, 2]);
  });

  it('uses fewer rows on a short viewport such as a phone in landscape', () => {
    expect(groupCallRows(1, 'short')).toEqual([1]);
    expect(groupCallRows(3, 'short')).toEqual([3]);
    expect(groupCallRows(4, 'short')).toEqual([4]);
    expect(groupCallRows(5, 'short')).toEqual([3, 2]);
    expect(groupCallRows(7, 'short')).toEqual([4, 3]);
    expect(groupCallRows(8, 'short')).toEqual([4, 4]);
    expect(groupCallRows(9, 'short')).toEqual([5, 4]);
  });

  it('fills the width for every count from 1 to 16 in every mode', () => {
    for (const mode of ['wide', 'compact', 'short'] as const) {
      for (let count = 1; count <= 16; count += 1) {
        const rows = groupCallRows(count, mode);
        expect(rows.reduce((sum, length) => sum + length, 0)).toBe(count);
        for (const length of rows) {
          expect([1, 2, 3, 4, 5]).toContain(length);
          expect(groupCallSpan(length) * length).toBe(GROUP_GRID_COLUMNS);
        }
        expect(groupCallSpans(rows)).toHaveLength(count);
      }
    }
  });

  it('returns no rows for an empty room', () => {
    expect(groupCallRows(0, 'wide')).toEqual([]);
    expect(groupCallRows(-2, 'compact')).toEqual([]);
    expect(groupCallSpan(0)).toBe(GROUP_GRID_COLUMNS);
  });
});
