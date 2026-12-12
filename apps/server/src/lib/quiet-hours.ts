/**
 * Quiet hours. The two settings are `HH:MM` strings read on the account's own
 * clock: `timeZone` holds the IANA zone (for example `Europe/Berlin`) that the
 * Settings control sends from the device. Without a zone, or with one this
 * runtime does not know, both ends are read in UTC. A window that starts later
 * than it ends crosses midnight (22:00–07:00). An unset or malformed pair, or a
 * window whose ends are equal, means no quiet hours.
 */
const HH_MM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** The local hour and minute across day boundaries in one format call. */
const CLOCK = new Map<string, Intl.DateTimeFormat>();

function clockFor(timeZone: string): Intl.DateTimeFormat | null {
  const cached = CLOCK.get(timeZone);
  if (cached) return cached;
  try {
    const format = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    CLOCK.set(timeZone, format);
    return format;
  } catch {
    return null;
  }
}

function minutesOf(value: string | null | undefined): number | null {
  const match = HH_MM.exec(value?.trim() ?? '');
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function utcMinutes(now: Date): number {
  return now.getUTCHours() * 60 + now.getUTCMinutes();
}

/** Minutes after midnight at `now`, read on the account's clock. */
export function localMinutes(now: Date, timeZone?: string | null): number {
  if (!timeZone) return utcMinutes(now);
  const clock = clockFor(timeZone);
  if (!clock) return utcMinutes(now);

  const parts = clock.formatToParts(now);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value);
  const minute = Number(parts.find((part) => part.type === 'minute')?.value);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return utcMinutes(now);
  return hour * 60 + minute;
}

/** True when `now` falls inside the window. The start is inside, the end is not. */
export function inQuietHours(
  start: string | null | undefined,
  end: string | null | undefined,
  now: Date,
  timeZone?: string | null,
): boolean {
  const from = minutesOf(start);
  const to = minutesOf(end);
  if (from === null || to === null || from === to) return false;

  const minute = localMinutes(now, timeZone);
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}
