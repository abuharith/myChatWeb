/**
 * Layout plan for the group call grid (WP-P3, layout only).
 *
 * The grid is drawn on sixty equal columns so every row can be filled with
 * only full-width tile groups: a row of 1, 2, 3, 4 or 5 tiles gives each tile
 * a span of 60, 30, 20, 15 or 12 columns. No row is left with an empty cell,
 * and 5 to 9 people no longer fall into a 3×3 grid with a hole for eight.
 */
export const GROUP_GRID_COLUMNS = 60;

/** A portrait phone has little width, so tiles stack in two columns at most. */
export const COMPACT_CALL_QUERY = '(max-width: 767.98px) and (orientation: portrait)';

/** A phone in landscape has little height: more columns, fewer rows. */
export const SHORT_CALL_QUERY = '(max-height: 499.98px)';

export type CallGridMode = 'compact' | 'short' | 'wide';

const COMPACT_PLAN: Record<number, number[]> = {
  1: [1],
  2: [1, 1],
  3: [2, 1],
  4: [2, 2],
  5: [2, 2, 1],
  6: [2, 2, 2],
  7: [2, 2, 2, 1],
  8: [2, 2, 2, 2],
  9: [2, 2, 2, 2, 1],
};

const SHORT_PLAN: Record<number, number[]> = {
  1: [1],
  2: [2],
  3: [3],
  4: [4],
  5: [3, 2],
  6: [3, 3],
  7: [4, 3],
  8: [4, 4],
  9: [5, 4],
};

const WIDE_PLAN: Record<number, number[]> = {
  1: [1],
  2: [2],
  3: [2, 1],
  4: [2, 2],
  5: [3, 2],
  6: [3, 3],
  7: [3, 2, 2],
  8: [3, 3, 2],
  9: [3, 3, 3],
};

const PLANS: Record<CallGridMode, { table: Record<number, number[]>; perRow: number }> = {
  compact: { table: COMPACT_PLAN, perRow: 2 },
  short: { table: SHORT_PLAN, perRow: 5 },
  wide: { table: WIDE_PLAN, perRow: 3 },
};

/**
 * Row lengths for `count` tiles. Every length is 1 to 5, so the sum of the
 * row lengths is `count` and each row fills the width.
 */
export function groupCallRows(count: number, mode: CallGridMode): number[] {
  const n = Math.max(0, Math.floor(count));
  if (n === 0) return [];
  const { table, perRow } = PLANS[mode];
  const plan = table[n];
  if (plan) return [...plan];
  const rows: number[] = [];
  for (let left = n; left > 0; left -= perRow) rows.push(Math.min(perRow, left));
  return rows;
}

/** Column span of one tile in a row of `rowLength` tiles. */
export function groupCallSpan(rowLength: number): number {
  const safe = Math.max(1, Math.floor(rowLength));
  return Math.max(1, Math.floor(GROUP_GRID_COLUMNS / safe));
}

/** Column span for each tile, in order, for the given plan. */
export function groupCallSpans(rows: number[]): number[] {
  return rows.flatMap((length) => Array.from({ length }, () => groupCallSpan(length)));
}
