/**
 * Theme choice (WP-L). The choice is per device: no database or API change.
 * Existing devices keep Dark until the person changes it; a new visitor
 * follows the device setting until they pick Light or Dark.
 */
export type ThemeChoice = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'voidlink:theme';
export const THEME_COLORS: Record<ResolvedTheme, string> = {
  dark: '#05030A',
  light: '#F6F2FB',
};

/** The installed splash uses the manifest colours, so each theme has one. */
export const MANIFEST_HREFS: Record<ResolvedTheme, string> = {
  dark: '/manifest.webmanifest',
  light: '/manifest-light.webmanifest',
};

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function isThemeChoice(value: string | null): value is ThemeChoice {
  return value === 'light' || value === 'dark' || value === 'system';
}

function hasExistingUsage(store: Storage): boolean {
  try {
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (key && key.startsWith('voidlink:') && key !== THEME_STORAGE_KEY) return true;
    }
  } catch {
    // Storage can be blocked; fall back to the dark default.
  }
  return false;
}

export function readThemeChoice(): ThemeChoice {
  const store = storage();
  if (!store) return 'dark';
  try {
    const saved = store.getItem(THEME_STORAGE_KEY);
    if (isThemeChoice(saved)) return saved;
    return hasExistingUsage(store) ? 'dark' : 'system';
  } catch {
    return 'dark';
  }
}

export function writeThemeChoice(choice: ThemeChoice): void {
  try {
    storage()?.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    // A blocked storage still lets the choice work for this page view.
  }
}

export function resolveTheme(choice: ThemeChoice, prefersDark: boolean): ResolvedTheme {
  if (choice === 'system') return prefersDark ? 'dark' : 'light';
  return choice;
}

export function systemPrefersDark(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    );
  } catch {
    return true;
  }
}

/** Apply the resolved theme to the page, the status bar and the colour scheme. */
export function applyTheme(
  choice: ThemeChoice,
  prefersDark: boolean = systemPrefersDark(),
): ResolvedTheme {
  const resolved = resolveTheme(choice, prefersDark);
  if (typeof document === 'undefined') return resolved;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', THEME_COLORS[resolved]);
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', resolved);
  document
    .querySelector('link[rel="manifest"]')
    ?.setAttribute('href', MANIFEST_HREFS[resolved]);
  document
    .querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
    ?.setAttribute('content', resolved === 'light' ? 'default' : 'black');
  return resolved;
}
