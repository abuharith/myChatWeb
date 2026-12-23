/**
 * The shell breakpoint. A viewport is "wide" only when it is both wide enough
 * and tall enough for the list, the chat and the rail to share the screen.
 * A phone in landscape (844×390) is wider than 768 px but too short, so it
 * keeps the single-pane phone layout.
 *
 * Tailwind's `md` screen in tailwind.config.ts uses the same media query text,
 * so CSS and JavaScript always agree on which layout is active.
 */
export const WIDE_LAYOUT_QUERY = '(min-width: 768px) and (min-height: 500px)';

export function matchesWideLayout(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia(WIDE_LAYOUT_QUERY).matches;
  } catch {
    return false;
  }
}
