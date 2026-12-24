/**
 * Shell breakpoints. Every wide layout also needs enough height: a phone in
 * landscape (844×390) is wider than 768 px but too short for the rail, list,
 * chat and panel, and a very short desktop window has the same problem.
 * `sm` stays width-only because it only scales controls and type inside the
 * phone layout.
 *
 * Tailwind's `md`, `lg`, `xl` and `2xl` screens in tailwind.config.ts use the
 * same media query text, so CSS and JavaScript always agree on the layout.
 */
export const WIDE_LAYOUT_QUERY = '(min-width: 768px) and (min-height: 500px)';
export const TABLET_QUERY = '(min-width: 1024px) and (min-height: 500px)';
export const RAIL_QUERY = '(min-width: 1280px) and (min-height: 500px)';
export const DOCKED_PANEL_QUERY = '(min-width: 1536px) and (min-height: 500px)';

/**
 * The chat column (header, thread, composer) is capped and centred on wide
 * screens so lines stay readable on an ultra-wide monitor. One class for all
 * three rows, so their left and right edges line up.
 */
export const CHAT_COLUMN_CLASS = 'mx-auto w-full max-w-[840px]';

export function matchesWideLayout(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia(WIDE_LAYOUT_QUERY).matches;
  } catch {
    return false;
  }
}
