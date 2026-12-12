/**
 * Quiet hours. The two settings are `HH:MM` strings and no account stores a
 * time zone, so both ends are read on the server's clock in UTC. A window that
 * starts later than it ends crosses midnight (22:00–07:00). An unset or
 * malformed pair, or a window whose ends are equal, means no quiet hours.
 */
const HH_MM = /^([01]\d|2[0-3]):([0-5]\d)$/;

function minutesOf(value: string | null | undefined): number | null {
  const match = HH_MM.exec(value?.trim() ?? '');
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** True when `now` falls inside the window. The start is inside, the end is not. */
export function inQuietHours(
  start: string | null | undefined,
  end: string | null | undefined,
  now: Date,
): boolean {
  const from = minutesOf(start);
  const to = minutesOf(end);
  if (from === null || to === null || from === to) return false;

  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}
