import { create } from 'zustand';
import type { CallDTO, CallKind, CallScope } from '@voidlink/shared';
import { useCallStore } from './call';

/** Why the browser cannot make a call, or why it refuses the microphone/camera. */
export type PreCallProblem = 'insecure' | 'unsupported' | 'mic-denied' | 'camera-denied';

export type PendingCall =
  | {
      type: 'start';
      conversationId: string;
      kind: CallKind;
      scope: CallScope;
      /** Person or group shown in the explainer title. */
      title: string;
    }
  | { type: 'join'; call: CallDTO; title: string };

/**
 * Set after the first explainer is accepted, per browser. The explainer
 * appears once; a real blocker (no HTTPS, old browser, refused permission)
 * shows the help dialog on every attempt.
 */
const SEEN_KEY = 'voidlink.call-check-seen';

export function hasSeenCallCheck(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function markCallCheckSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, '1');
  } catch {
    // Private mode: the explainer simply shows again next time.
  }
}

/** A missing browser API or a plain-HTTP page: the call cannot start at all. */
export function environmentProblem(): 'insecure' | 'unsupported' | null {
  if (typeof window === 'undefined') return null;
  if (window.isSecureContext === false) return 'insecure';
  const hasMedia = Boolean(navigator.mediaDevices?.getUserMedia);
  const hasRtc = typeof RTCPeerConnection !== 'undefined';
  if (!hasMedia || !hasRtc) return 'unsupported';
  return null;
}

async function permissionState(
  name: 'microphone' | 'camera',
): Promise<PermissionState | 'unknown'> {
  const permissions = typeof navigator === 'undefined' ? undefined : navigator.permissions;
  if (!permissions?.query) return 'unknown';
  try {
    const status = await permissions.query({ name } as PermissionDescriptor);
    return status.state;
  } catch {
    return 'unknown';
  }
}

/** A permission the browser already refuses, so the call would fail before it rings. */
export async function blockedPermission(
  kind: CallKind,
): Promise<'mic-denied' | 'camera-denied' | null> {
  if ((await permissionState('microphone')) === 'denied') return 'mic-denied';
  if (kind === 'VIDEO' && (await permissionState('camera')) === 'denied') return 'camera-denied';
  return null;
}

interface PreCallState {
  open: boolean;
  pending: PendingCall | null;
  /** Null when the dialog is the first-call explainer with a Start button. */
  problem: PreCallProblem | null;
  /** Check the browser, then either show the dialog or run the call at once. */
  request: (pending: PendingCall) => Promise<void>;
  /** First-call explainer accepted: remember it and run the call. */
  confirm: () => void;
  /** Re-check after the person changed the browser settings. */
  retry: () => Promise<void>;
  close: () => void;
}

function kindOf(pending: PendingCall): CallKind {
  return pending.type === 'join' ? pending.call.kind : pending.kind;
}

function run(pending: PendingCall): void {
  const calls = useCallStore.getState();
  if (pending.type === 'join') void calls.joinExisting(pending.call);
  else void calls.start(pending.conversationId, pending.kind, pending.scope);
}

export const usePreCallStore = create<PreCallState>((set, get) => ({
  open: false,
  pending: null,
  problem: null,

  request: async (pending) => {
    if (get().open) return;
    const problem: PreCallProblem | null =
      environmentProblem() ?? (await blockedPermission(kindOf(pending)));
    if (problem || !hasSeenCallCheck()) {
      set({ open: true, pending, problem });
      return;
    }
    run(pending);
  },

  confirm: () => {
    const pending = get().pending;
    markCallCheckSeen();
    set({ open: false, pending: null, problem: null });
    if (pending) run(pending);
  },

  retry: async () => {
    const pending = get().pending;
    if (!pending) return;
    const problem: PreCallProblem | null =
      environmentProblem() ?? (await blockedPermission(kindOf(pending)));
    if (problem) {
      set({ problem });
      return;
    }
    if (hasSeenCallCheck()) {
      set({ open: false, pending: null, problem: null });
      run(pending);
    } else {
      // First call and now allowed: show the short explainer instead.
      set({ problem: null });
    }
  },

  close: () => set({ open: false, pending: null, problem: null }),
}));

/** Gate a new call or a group join through the pre-call check. */
export function requestCall(pending: PendingCall): void {
  void usePreCallStore.getState().request(pending);
}
