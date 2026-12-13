import { describe, expect, it } from 'vitest';
import { startZoneHeartbeat, ZONE_HEARTBEAT_MS } from './zoneHeartbeat';
import type { HeartbeatTarget } from './zoneHeartbeat';

/** Stands in for the page: records timers, records the online listener. */
class FakePage implements HeartbeatTarget {
  readonly intervals = new Map<number, { handler: () => void; ms: number }>();
  readonly listeners = new Set<() => void>();
  #next = 1;

  setInterval(handler: () => void, ms: number): number {
    const id = this.#next++;
    this.intervals.set(id, { handler, ms });
    return id;
  }

  clearInterval(id: unknown): void {
    this.intervals.delete(id as number);
  }

  addEventListener(_type: 'online', listener: () => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: 'online', listener: () => void): void {
    this.listeners.delete(listener);
  }

  runIntervals(): void {
    for (const { handler } of this.intervals.values()) handler();
  }

  goOnline(): void {
    for (const listener of this.listeners) listener();
  }
}

describe('quiet-hours zone heartbeat', () => {
  it('checks the zone on a fifteen-minute beat and stops on cleanup', () => {
    const page = new FakePage();
    let calls = 0;

    const stop = startZoneHeartbeat(() => {
      calls += 1;
    }, { target: page });

    const [only] = [...page.intervals.values()];
    expect(only?.ms).toBe(ZONE_HEARTBEAT_MS);

    page.runIntervals();
    page.runIntervals();
    expect(calls).toBe(2);

    stop();
    expect(page.intervals.size).toBe(0);
    page.runIntervals();
    expect(calls).toBe(2);
  });

  it('checks the zone as soon as the network comes back', () => {
    const page = new FakePage();
    let calls = 0;

    const stop = startZoneHeartbeat(() => {
      calls += 1;
    }, { target: page });

    page.goOnline();
    expect(calls).toBe(1);

    stop();
    page.goOnline();
    expect(calls).toBe(1);
    expect(page.listeners.size).toBe(0);
  });

  it('takes a copied beat interval for a test and keeps it', () => {
    const page = new FakePage();
    let calls = 0;

    const stop = startZoneHeartbeat(() => {
      calls += 1;
    }, { target: page, intervalMs: 1_000 });

    expect([...page.intervals.values()][0]?.ms).toBe(1_000);
    page.runIntervals();
    expect(calls).toBe(1);

    stop();
  });
});
