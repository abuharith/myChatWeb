import { afterEach, describe, expect, it } from 'vitest';
import { claimCallRoom } from './callLeader';
import type { RingLockManager } from './ringLeader';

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

describe('call room leadership', () => {
  afterEach(() => setLocks(undefined));

  it('gives the room to one tab and refuses the other', async () => {
    setLocks(new FakeLocks());

    const first = await claimCallRoom('call-1');
    expect(first).not.toBeNull();

    const second = await claimCallRoom('call-1');
    expect(second).toBeNull();

    // Another call, another room.
    expect(await claimCallRoom('call-2')).not.toBeNull();

    first!.release();
    await flush();
    const afterRelease = await claimCallRoom('call-1');
    expect(afterRelease).not.toBeNull();
    afterRelease!.release();
  });

  it('joins without a lock where the Web Locks API is unavailable', async () => {
    setLocks(undefined);
    const lease = await claimCallRoom('call-1');
    expect(lease).not.toBeNull();
    lease!.release();
  });
});
