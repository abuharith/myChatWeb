import type { UserSettingsDTO } from '@voidlink/shared';

/**
 * The device zone moves with the person. The Settings screen and the silent
 * sync both read it here, so a trip moves the quiet-hours clock without a
 * press. Only the zone travels: the saved window stays as the person set it.
 */
export function deviceTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

type WindowSettings = Pick<UserSettingsDTO, 'dndStartsAt' | 'dndEndsAt' | 'timeZone'>;

/**
 * The patch that moves a saved window to `zone`, or null when there is nothing
 * to do: no window is set, the device zone is unknown, or the saved zone is
 * already the device zone. The patch never carries the two times.
 */
export function zoneSyncPatch(
  settings: WindowSettings | null,
  zone: string | null,
): { timeZone: string } | null {
  if (!settings || !zone) return null;
  if (!settings.dndStartsAt || !settings.dndEndsAt) return null;
  if (settings.timeZone === zone) return null;
  return { timeZone: zone };
}
