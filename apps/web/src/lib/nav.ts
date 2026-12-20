/**
 * Navigation model and its device memory.
 *
 * Mobile shows the five primary tabs (Chats, Calls, Status, Contacts, More).
 * Media, Settings and Admin live under More on mobile and in the desktop rail
 * below a divider. The last screen, the rail width and each tab's scroll
 * position are kept in localStorage so a reload puts the reader back where
 * they were.
 */

export type PrimaryTab = 'chats' | 'calls' | 'status' | 'contacts' | 'more';

export type ScreenId = PrimaryTab | 'media' | 'settings' | 'admin';

export const PRIMARY_TABS: readonly PrimaryTab[] = [
  'chats',
  'calls',
  'status',
  'contacts',
  'more',
];

/** Destinations that are not primary tabs: the More page on mobile, the rail below the line on desktop. */
export const MORE_SCREENS: readonly ScreenId[] = ['media', 'settings', 'admin'];

/** Spoken name of each screen, used by the shell's live region. */
export const SCREEN_LABELS: Record<ScreenId, string> = {
  chats: 'Chats',
  calls: 'Calls',
  status: 'Status',
  contacts: 'Contacts',
  more: 'More',
  media: 'Media',
  settings: 'Settings',
  admin: 'Admin',
};

const SCREENS: readonly ScreenId[] = [...PRIMARY_TABS, ...MORE_SCREENS];

const SCREEN_KEY = 'voidlink:nav:screen';
const RAIL_KEY = 'voidlink:nav:rail';
const SCROLL_KEY = 'voidlink:nav:scroll';

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function read(key: string): string | null {
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    storage()?.setItem(key, value);
  } catch {
    // storage may be unavailable (private mode); the app still works without memory
  }
}

export function isScreenId(value: unknown): value is ScreenId {
  return typeof value === 'string' && (SCREENS as readonly string[]).includes(value);
}

/** The mobile tab that owns a screen. Media, Settings and Admin sit under More. */
export function primaryOf(screen: ScreenId): PrimaryTab {
  return (PRIMARY_TABS as readonly string[]).includes(screen)
    ? (screen as PrimaryTab)
    : 'more';
}

/**
 * Normalise a remembered screen. An unknown value or Admin for a non-admin
 * account falls back to Chats.
 */
export function resolveScreen(
  raw: string | null | undefined,
  isAdmin: boolean,
): ScreenId {
  if (!isScreenId(raw)) return 'chats';
  if (raw === 'admin' && !isAdmin) return 'chats';
  return raw;
}

export function loadScreen(isAdmin: boolean): ScreenId {
  return resolveScreen(read(SCREEN_KEY), isAdmin);
}

export function saveScreen(screen: ScreenId): void {
  write(SCREEN_KEY, screen);
}

/** The desktop rail starts expanded; `true` means icon-only. */
export function loadRailCollapsed(): boolean {
  return read(RAIL_KEY) === 'collapsed';
}

export function saveRailCollapsed(collapsed: boolean): void {
  write(RAIL_KEY, collapsed ? 'collapsed' : 'expanded');
}

function loadScrollMap(): Partial<Record<ScreenId, number>> {
  try {
    const parsed = JSON.parse(read(SCROLL_KEY) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: Partial<Record<ScreenId, number>> = {};
    for (const screen of SCREENS) {
      const value = (parsed as Record<string, unknown>)[screen];
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        clean[screen] = value;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function loadScrollTop(screen: ScreenId): number {
  return loadScrollMap()[screen] ?? 0;
}

export function saveScrollTop(screen: ScreenId, top: number): void {
  if (!Number.isFinite(top)) return;
  const map = loadScrollMap();
  if (top <= 0) delete map[screen];
  else map[screen] = Math.round(top);
  if (Object.keys(map).length === 0) {
    try {
      storage()?.removeItem(SCROLL_KEY);
    } catch {
      // ignore
    }
    return;
  }
  write(SCROLL_KEY, JSON.stringify(map));
}
