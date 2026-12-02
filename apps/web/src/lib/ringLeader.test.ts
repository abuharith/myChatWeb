import { afterEach, describe, expect, it, vi } from 'vitest';
import { claimRingtone, type RingLockManager } from './ringLeader';

/** Minimal Web Locks stand-in: one holder per name, `ifAvailable` semantics. */
class FakeLocks implements RingLockManager {
  private held = new Set<string>();

  async request(
    name: string,
    _options: { ifAvailable: true },
    callback: (lock: { name: string } | null) => Promise<void> | void,
  ) {
    if (this.held.has(name)) {
      await callback(null);
      return;
    }
    this.held.add(name);
    void Promise.resolve(callback({ name })).finally(() => this.held.delete(name));
  }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function setLocks(value: RingLockManager | undefined) {
  Object.defineProperty(globalThis.navigator, 'locks', { value, configurable: true });
}

describe('ringtone leadership', () => {
  afterEach(() => setLocks(undefined));

  it('rings in one tab only and hands over when that lease is released', async () => {
    setLocks(new FakeLocks());
    const first = vi.fn();
    const second = vi.fn();

    const lease = claimRingtone('call-1', first);
    await flush();
    expect(first).toHaveBeenCalledTimes(1);

    claimRingtone('call-1', second);
    await flush();
    expect(second).not.toHaveBeenCalled();

    lease.release();
    await flush();
    const next = vi.fn();
    claimRingtone('call-1', next);
    await flush();
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('still rings where the browser has no Web Locks API', () => {
    setLocks(undefined);
    const ring = vi.fn();
    claimRingtone('call-2', ring);
    expect(ring).toHaveBeenCalledTimes(1);
  });
});
