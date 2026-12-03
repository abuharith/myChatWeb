import { lockManager } from './ringLeader';

export interface CallRoomLease {
  release: () => void;
}

/**
 * One tab of a browser profile owns a call's LiveKit room. Two tabs joining
 * with the same account identity make the SFU disconnect the older session
 * (`DUPLICATE_IDENTITY`), which looks like a call randomly dropping itself.
 * A Web Lock, shared by every tab of the profile, elects the first tab; the
 * others are told the call is already open instead of stealing the identity.
 *
 * Returns `null` when another tab holds the room. Without Web Locks there is
 * no cross-tab coordination available, so the join proceeds and the store's
 * own phase check still rejects a double join inside one tab.
 */
export async function claimCallRoom(callId: string): Promise<CallRoomLease | null> {
  const locks = lockManager();
  if (!locks) return { release: () => undefined };

  let releaseHold: (() => void) | null = null;
  return new Promise<CallRoomLease | null>((resolve) => {
    void locks
      .request(`voidlink:call-room:${callId}`, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(null);
          return;
        }
        resolve({ release: () => releaseHold?.() });
        return new Promise<void>((done) => {
          releaseHold = done;
        });
      })
      .catch(() => resolve(null));
  });
}
