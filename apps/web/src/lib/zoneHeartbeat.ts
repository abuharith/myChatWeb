/**
 * The quiet-hours zone follows the device, but only while some part of the app
 * is running: a browser gives a page no timer and no network event once the tab
 * or the browser is closed. This beat covers the gap a focus event leaves — a
 * tab left open in the background, an installed app, a laptop that travels
 * while it stays on — and it re-reads the zone when the network comes back
 * after an offline stretch.
 *
 * The sync it calls is cheap when nothing changed: it writes only when the
 * saved zone differs from the device zone.
 */

/** How often an open app checks the device zone again. */
export const ZONE_HEARTBEAT_MS = 15 * 60 * 1000;

type Sync = () => void | Promise<void>;

/** The two things the beat needs from the page, so a test can stand in. */
export interface HeartbeatTarget {
  setInterval(handler: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
  addEventListener(type: 'online', listener: () => void): void;
  removeEventListener(type: 'online', listener: () => void): void;
}

/**
 * Starts the beat and answers the function that stops it. The sync may return
 * a promise; a failed one is the sync's own business and is not awaited here,
 * so one slow request never stacks up behind the next tick.
 */
export function startZoneHeartbeat(
  sync: Sync,
  options: { intervalMs?: number; target?: HeartbeatTarget } = {},
): () => void {
  const target = options.target ?? (globalThis as unknown as HeartbeatTarget);
  const intervalMs = options.intervalMs ?? ZONE_HEARTBEAT_MS;
  const tick = () => void sync();

  const timer = target.setInterval(tick, intervalMs);
  target.addEventListener('online', tick);

  return () => {
    target.clearInterval(timer);
    target.removeEventListener('online', tick);
  };
}
