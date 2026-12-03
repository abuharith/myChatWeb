/**
 * Only one tab of an account should play the ringtone: every tab shows the
 * banner, but a dozen tabs ringing at once is noise, not urgency.
 *
 * The first tab to take the call's Web Lock rings. `ifAvailable` keeps the
 * others silent instead of queueing them, so a tab that opens mid-ring cannot
 * start a second ringtone. Releasing the lease (answered, declined, expired, or
 * tab closed) lets the next tab claim it if the call is somehow still ringing.
 */
export interface RingLease {
  release: () => void;
}

interface RingLock {
  name: string;
}

export interface RingLockManager {
  request(
    name: string,
    options: { ifAvailable: true },
    callback: (lock: RingLock | null) => Promise<void> | void,
  ): Promise<unknown>;
}

export function lockManager(): RingLockManager | null {
  if (typeof navigator === 'undefined') return null;
  const locks = (navigator as Navigator & { locks?: RingLockManager }).locks;
  return locks ?? null;
}

/**
 * Runs `onGranted` in the tab that wins the call's lock. Without the Web Locks
 * API there is no way to coordinate tabs, so the ring plays as before.
 */
export function claimRingtone(callId: string, onGranted: () => void): RingLease {
  const locks = lockManager();
  let released = false;
  let releaseHold: (() => void) | null = null;

  if (!locks) {
    onGranted();
    return {
      release: () => {
        released = true;
      },
    };
  }

  void locks
    .request(`voidlink:ringtone:${callId}`, { ifAvailable: true }, (lock) => {
      // The invitation may have ended before the lock was answered.
      if (!lock || released) return;
      onGranted();
      return new Promise<void>((resolve) => {
        releaseHold = resolve;
      });
    })
    .catch(() => {
      // Locks are best-effort: a tab that cannot take one simply stays silent
      // rather than ringing over the tab that holds it.
    });

  return {
    release: () => {
      released = true;
      releaseHold?.();
      releaseHold = null;
    },
  };
}
