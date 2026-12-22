import { useEffect, useState } from 'react';
import type { CallKind } from '@voidlink/shared';
import {
  usePreCallStore,
  type PendingCall,
  type PreCallProblem,
} from '../../store/precall';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

export function pendingKind(pending: PendingCall): CallKind {
  return pending.type === 'join' ? pending.call.kind : pending.kind;
}

export function pendingIsGroup(pending: PendingCall): boolean {
  return pending.type === 'join' ? pending.call.scope === 'GROUP' : pending.scope === 'GROUP';
}

export function problemCopy(
  problem: PreCallProblem,
  kind: CallKind,
): { title: string; description: string } {
  switch (problem) {
    case 'insecure':
      return {
        title: 'Calls need a secure connection',
        description: 'Open VoidLink with https:// in your browser, then try again.',
      };
    case 'unsupported':
      return {
        title: 'This browser cannot make calls',
        description: 'Open VoidLink in a new version of Chrome, Safari, Firefox or Edge.',
      };
    case 'mic-denied':
      return {
        title: 'Allow the microphone',
        description:
          'The browser blocks the microphone for this site. Open the site settings (the lock icon in the address bar), allow the microphone, then try again.',
      };
    case 'camera-denied':
      return {
        title: 'Allow the camera',
        description:
          kind === 'VIDEO'
            ? 'The browser blocks the camera for this site. Open the site settings (the lock icon in the address bar), allow the camera, then try again.'
            : 'The browser blocks the camera for this site. Allow it in the site settings, then try again.',
      };
  }
}

export function explainCopy(pending: PendingCall): { title: string; description: string } {
  const kind = pendingKind(pending);
  const group = pendingIsGroup(pending);
  const media =
    kind === 'VIDEO'
      ? 'Your browser will ask to use your microphone and camera.'
      : 'Your browser will ask to use your microphone.';
  if (pending.type === 'join') {
    return {
      title: 'Join the call?',
      description: `${media} Choose Allow to join the call.`,
    };
  }
  const noun = group
    ? `group ${kind === 'VIDEO' ? 'video' : 'voice'} call`
    : `${kind === 'VIDEO' ? 'video' : 'voice'} call`;
  const place = pending.title ? ` ${group ? 'in' : 'with'} ${pending.title}` : '';
  return {
    title: `Start a ${noun}${place}?`,
    description: `${media} Choose Allow to start the call.`,
  };
}

function useDeviceNames(open: boolean, hasProblem: boolean) {
  const [devices, setDevices] = useState<{ microphone: string | null; camera: string | null }>({
    microphone: null,
    camera: null,
  });

  useEffect(() => {
    if (!open || hasProblem) return;
    const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    let cancelled = false;
    void media
      .enumerateDevices()
      .then((list) => {
        if (cancelled) return;
        const label = (kind: MediaDeviceKind) =>
          list.find((device) => device.kind === kind)?.label || null;
        setDevices({ microphone: label('audioinput'), camera: label('videoinput') });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, hasProblem]);

  return devices;
}

/**
 * Shown before a call starts. The first call on a browser gets a short
 * explainer (the browser is about to ask for the microphone and camera). A
 * real blocker — no HTTPS, an old browser, a refused permission — always gets
 * a step the person can take.
 */
export function PreCallDialog() {
  const open = usePreCallStore((state) => state.open);
  const pending = usePreCallStore((state) => state.pending);
  const problem = usePreCallStore((state) => state.problem);
  const confirm = usePreCallStore((state) => state.confirm);
  const retry = usePreCallStore((state) => state.retry);
  const close = usePreCallStore((state) => state.close);
  const devices = useDeviceNames(open, Boolean(problem));

  if (!pending) return null;

  const kind = pendingKind(pending);
  const copy = problem ? problemCopy(problem, kind) : explainCopy(pending);
  const action = pending.type === 'join' ? 'Join call' : 'Start call';

  return (
    <Modal
      open={open}
      onClose={close}
      size="sm"
      title={copy.title}
      description={copy.description}
      footer={
        problem ? (
          <>
            <Button variant="ghost" className="min-h-11" onClick={close}>
              Close
            </Button>
            {problem !== 'unsupported' ? (
              <Button variant="gold" className="min-h-11" onClick={() => void retry()}>
                Try again
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <Button variant="ghost" className="min-h-11" onClick={close}>
              Cancel
            </Button>
            <Button variant="gold" className="min-h-11" onClick={confirm}>
              {action}
            </Button>
          </>
        )
      }
    >
      {problem ? null : (
        <div className="space-y-3 text-sm">
          <dl className="space-y-1.5">
            <div className="flex justify-between gap-4">
              <dt className="text-bone/60">Microphone</dt>
              <dd data-testid="precall-microphone" className="truncate text-right text-bone">
                {devices.microphone ?? 'Default device'}
              </dd>
            </div>
            {kind === 'VIDEO' ? (
              <div className="flex justify-between gap-4">
                <dt className="text-bone/60">Camera</dt>
                <dd data-testid="precall-camera" className="truncate text-right text-bone">
                  {devices.camera ?? 'Default device'}
                </dd>
              </div>
            ) : null}
          </dl>
          <p className="text-sm text-bone/60">
            If you block the request, you can allow it again in the site settings.
          </p>
        </div>
      )}
    </Modal>
  );
}
