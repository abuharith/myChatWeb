import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { ConnectionQuality } from '@voidlink/shared';
import { formatElapsed } from '../../lib/format';
import { claimRingtone } from '../../lib/ringLeader';
import { startRingtone, stopRingtone } from '../../lib/ringtone';
import { peerName, useCallStore } from '../../store/call';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { GemIcon } from '../ui/GemIcon';
import { IncomingCallBanner } from './IncomingCallBanner';
import { GroupCallOverlay } from './GroupCallOverlay';

/** Plain words for the end reason shown under "Call ended". */
const ENDED_LABELS: Record<string, string> = {
  SELF_HANGUP: 'You ended the call',
  HANGUP: 'The other person ended the call',
  DECLINED: 'The call was declined',
  MISSED: 'No answer',
  TIMEOUT: 'No answer',
  BUSY: 'The other person is busy',
  CANCELED: 'The call was canceled',
  NETWORK: 'The connection was lost',
  KICKED: 'You were removed from the call',
  LEFT_GROUP: 'You left the group call',
  ERROR: 'Something went wrong',
};

function endedReasonLabel(reason: string): string {
  return ENDED_LABELS[reason] ?? 'The call ended';
}

function Video({
  stream,
  muted,
  mirrored,
  className,
  elementRef,
  testId,
}: {
  stream: MediaStream | null;
  muted: boolean;
  mirrored?: boolean;
  className?: string;
  /** Lets the parent drive picture-in-picture on this element. */
  elementRef?: MutableRefObject<HTMLVideoElement | null>;
  testId?: string;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.srcObject = stream;
    return () => {
      element.srcObject = null;
    };
  }, [stream]);

  return (
    <video
      ref={(element) => {
        ref.current = element;
        if (elementRef) elementRef.current = element;
      }}
      data-testid={testId}
      autoPlay
      playsInline
      muted={muted}
      className={className}
      style={mirrored ? { transform: 'scaleX(-1)' } : undefined}
    />
  );
}

function Icon({ path, size = 18 }: { path: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const PHONE =
  'M5.5 4.5h3l1.4 3.6-2 1.5a12.5 12.5 0 0 0 6.5 6.5l1.5-2 3.6 1.4v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 3.5 6.7a2 2 0 0 1 2-2.2Z';
const VIDEO = 'M3.5 7.5h9v9h-9zM12.5 10.5l5-3v9l-5-3';
const MIC =
  'M12 3.5a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-5 0V6A2.5 2.5 0 0 1 12 3.5ZM6.5 11a5.5 5.5 0 0 0 11 0M12 16.5V20';
const MIC_OFF =
  'M4 4l16 16M9.5 6.5V6a2.5 2.5 0 0 1 5 0v5a2.5 2.5 0 0 1-.7 1.8M6.5 11a5.5 5.5 0 0 0 8.4 4.7M12 16.5V20';
const CAM_OFF = 'M4 4l16 16M3.5 7.5h9v2M14.5 10.5l3-2v7l-3-1.5M12.5 16.5h-9v-9';
const SCREEN = 'M3.5 5.5h17v11h-17zM8.5 20h7M12 16.5V20';
const PIP = 'M3.5 5.5h17v13h-17zM12.5 12.5h6v4h-6z';

function statusLabel(phase: string): string {
  if (phase === 'outgoing') return 'Ringing…';
  if (phase === 'connecting') return 'Connecting…';
  return '';
}

/** Whole seconds since the call was answered, re-rendering once a second. */
function useElapsed(answeredAtMs: number | null): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (answeredAtMs === null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [answeredAtMs]);

  if (answeredAtMs === null) return 0;
  return Math.max(0, Math.floor((now - answeredAtMs) / 1000));
}

const QUALITY_TONES: Record<ConnectionQuality, { label: string; color: string } | null> = {
  EXCELLENT: { label: 'Excellent', color: 'var(--gem-emerald)' },
  GOOD: { label: 'Good', color: 'var(--gem-emerald)' },
  FAIR: { label: 'Fair', color: 'var(--gem-amber)' },
  POOR: { label: 'Poor', color: 'var(--gem-crimson)' },
  UNKNOWN: null,
};

function QualityBadge({
  quality,
  stats,
}: {
  quality: ConnectionQuality;
  stats: { rtt: number; loss: number } | null;
}) {
  const tone = QUALITY_TONES[quality];
  if (!tone) return null;
  const detail = stats
    ? ` · ${Math.round(stats.rtt)} ms · ${(stats.loss * 100).toFixed(1)}% loss`
    : '';
  return (
    <span
      className="inline-flex items-center gap-1.5"
      title={`Connection quality: ${tone.label}${detail}`}
    >
      <span
        aria-hidden
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: tone.color }}
      />
      <span>{tone.label}</span>
    </span>
  );
}

export function CallOverlay() {
  const phase = useCallStore((state) => state.phase);
  const call = useCallStore((state) => state.call);
  const incoming = useCallStore((state) => state.incoming);
  const localStream = useCallStore((state) => state.localStream);
  const remoteStream = useCallStore((state) => state.remoteStream);
  const screenStream = useCallStore((state) => state.screenStream);
  const screenSharing = useCallStore((state) => state.screenSharing);
  const muted = useCallStore((state) => state.muted);
  const cameraOn = useCallStore((state) => state.cameraOn);
  const error = useCallStore((state) => state.error);
  const endedReason = useCallStore((state) => state.endedReason);
  const answeredAtMs = useCallStore((state) => state.answeredAtMs);
  const quality = useCallStore((state) => state.quality);
  const qualityStats = useCallStore((state) => state.qualityStats);
  const elapsed = useElapsed(answeredAtMs);
  const accept = useCallStore((state) => state.accept);
  const decline = useCallStore((state) => state.decline);
  const hangup = useCallStore((state) => state.hangup);
  const dismiss = useCallStore((state) => state.dismiss);
  const toggleMute = useCallStore((state) => state.toggleMute);
  const toggleCamera = useCallStore((state) => state.toggleCamera);
  const toggleScreenShare = useCallStore((state) => state.toggleScreenShare);

  // Picture-in-picture only exists for a real remote video track; the element is
  // mounted hidden for audio calls, so the button follows hasRemoteVideo below.
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const [pipActive, setPipActive] = useState(false);
  useEffect(() => {
    const element = remoteVideoRef.current;
    if (!element) return;
    const enter = () => setPipActive(true);
    const leave = () => setPipActive(false);
    element.addEventListener('enterpictureinpicture', enter);
    element.addEventListener('leavepictureinpicture', leave);
    return () => {
      element.removeEventListener('enterpictureinpicture', enter);
      element.removeEventListener('leavepictureinpicture', leave);
    };
  }, [remoteStream]);

  const togglePip = async () => {
    const element = remoteVideoRef.current;
    if (!element) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await element.requestPictureInPicture();
    } catch {
      // Firefox and older Safari do not expose the API; the button stays hidden.
    }
  };

  // Ring only while the invitation is on screen; a late call:ended, an accept,
  // a decline or the ring expiring all leave this phase and stop the sound.
  useEffect(() => {
    if (phase !== 'incoming' || !incoming) return;
    let cancelled = false;
    let expiry: ReturnType<typeof setTimeout> | null = null;

    // Every tab shows the banner; only the tab holding the call's Web Lock
    // rings, and silence on the others keeps a second tab from doubling it.
    const lease = claimRingtone(incoming.callId, () => {
      if (cancelled) return;
      startRingtone();
      const remaining = Date.parse(incoming.expiresAt) - Date.now();
      if (Number.isFinite(remaining)) {
        expiry = setTimeout(stopRingtone, Math.max(0, remaining));
      }
    });

    return () => {
      cancelled = true;
      lease.release();
      if (expiry) clearTimeout(expiry);
      stopRingtone();
    };
  }, [phase, incoming]);

  // An idle error card clears itself after a few seconds so it cannot sit over
  // the tab bar or follow the reader to another screen.
  useEffect(() => {
    if (phase !== 'idle' || !error) return;
    const timer = window.setTimeout(() => dismiss(), 8000);
    return () => window.clearTimeout(timer);
  }, [phase, error, dismiss]);

  if (phase === 'incoming' && incoming) {
    return (
      <IncomingCallBanner
        incoming={incoming}
        onAccept={() => void accept()}
        onDecline={decline}
      />
    );
  }

  if (phase === 'idle') {
    if (error) {
      return (
        <div className="fixed bottom-[calc(5.75rem+env(safe-area-inset-bottom))] right-3 z-[75] w-[min(22rem,calc(100vw-1.5rem))] md:bottom-5 md:right-5">
          <div
            role="alert"
            className="glass-heavy chamfer border border-[color:rgba(255,90,31,0.35)] p-3.5"
          >
            <p className="text-sm text-[color:var(--ember)]">{error}</p>
            <button
              type="button"
              onClick={dismiss}
              className="mt-2 font-mono text-xs uppercase tracking-[0.14em] text-bone/65 hover:text-bone"
            >
              Dismiss
            </button>
          </div>
        </div>
      );
    }
    if (!endedReason) return null;
    // A corner note, not a screen: the call phase is already idle, so a new
    // call can ring and start while this is still visible.
    return (
      <div className="pointer-events-none fixed bottom-[calc(5.75rem+env(safe-area-inset-bottom))] right-3 z-[75] w-[min(22rem,calc(100vw-1.5rem))] md:bottom-5 md:right-5">
        <div
          role="status"
          className="glass-heavy chamfer pointer-events-auto flex items-center gap-3 border border-[color:var(--hairline)] p-3.5"
        >
          <GemIcon gem="crimson" size={22} className="shrink-0 opacity-80" />
          <div className="min-w-0 flex-1">
            <p className="text-sm text-bone">Call ended</p>
            <p className="mt-0.5 font-mono text-xs uppercase tracking-[0.14em] text-bone/60">
              {endedReasonLabel(endedReason)}
            </p>
          </div>
          <Button variant="metal" size="sm" onClick={dismiss}>
            Close
          </Button>
        </div>
      </div>
    );
  }

  // A group call has no single remote stream or peer connection: LiveKit owns
  // the participants and their tracks, so it renders its own surface.
  if (call?.scope === 'GROUP') {
    return <GroupCallOverlay />;
  }

  // Resolve against the local user: excluding the initiator showed the callee
  // their own name.
  const name = call ? peerName(call) : 'Call';
  const hasRemoteVideo = Boolean(remoteStream?.getVideoTracks().length);
  const isVideo = call?.kind === 'VIDEO';
  const status = phase === 'active' ? formatElapsed(elapsed) : statusLabel(phase);

  return (
    <div className="fixed inset-0 z-[75] flex flex-col bg-[rgba(5,3,10,0.94)]">
      <div className="relative flex-1 overflow-hidden">
        {remoteStream ? (
          <Video
            stream={remoteStream}
            muted={false}
            elementRef={remoteVideoRef}
            testId="remote-video"
            className={
              hasRemoteVideo
                ? 'h-full w-full object-cover'
                : 'pointer-events-none absolute h-px w-px opacity-0'
            }
          />
        ) : null}

        {!hasRemoteVideo ? (
          <div className="flex h-full flex-col items-center justify-center gap-4">
            <div className="relative">
              <div
                aria-hidden
                className="absolute inset-0 -z-10 animate-pulse blur-2xl"
                style={{
                  background:
                    'radial-gradient(circle, rgba(155,92,255,0.28), transparent 70%)',
                }}
              />
              <Avatar name={name} size="xl" gem="violet" />
            </div>
            <div className="text-center">
              <h2 className="font-display text-2xl tracking-[0.08em] text-bone">{name}</h2>
              <p className="mt-1 flex flex-wrap items-center justify-center gap-2 font-mono text-xs uppercase tracking-[0.16em] text-bone/60">
                {status ? <span data-testid="call-timer">{status}</span> : null}
                {phase === 'active' ? (
                  <QualityBadge quality={quality} stats={qualityStats} />
                ) : null}
              </p>
            </div>
          </div>
        ) : (
          <div className="absolute left-4 top-4 border border-[color:var(--hairline)] bg-black/40 px-3 py-1.5">
            <p className="font-display text-sm tracking-[0.06em] text-bone">{name}</p>
            <p className="flex items-center gap-2 font-mono text-xs uppercase tracking-[0.14em] text-bone/60">
              {status ? <span data-testid="call-timer">{status}</span> : null}
              {phase === 'active' ? (
                <QualityBadge quality={quality} stats={qualityStats} />
              ) : null}
            </p>
          </div>
        )}

        {hasRemoteVideo ? (
          <button
            type="button"
            onClick={() => void togglePip()}
            aria-label={pipActive ? 'Exit picture in picture' : 'Picture in picture'}
            aria-pressed={pipActive}
            data-testid="pip-toggle"
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full border border-[color:var(--hairline)] bg-black/50 text-bone/75 hover:text-bone"
          >
            <Icon path={PIP} size={18} />
          </button>
        ) : null}

        {(isVideo || screenSharing) && (localStream || screenStream) ? (
          <div className="absolute bottom-24 right-4 w-32 overflow-hidden border border-[color:var(--hairline-strong)] bg-black/60 shadow-[var(--shadow-plate)] sm:w-44">
            <Video
              stream={screenStream ?? localStream}
              muted
              mirrored={!screenSharing}
              testId="local-video"
              className="aspect-video w-full object-cover"
            />
          </div>
        ) : null}

        {error ? (
          <p className="absolute inset-x-0 bottom-20 mx-auto w-fit max-w-[90%] bg-black/60 px-3 py-1.5 text-center text-xs text-[color:var(--ember)]">
            {error}
          </p>
        ) : null}
      </div>

      <div className="flex items-center justify-center gap-3 border-t border-[color:var(--hairline)] bg-[rgba(9,5,16,0.8)] px-4 py-4">
        <button
          type="button"
          onClick={toggleMute}
          aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
          aria-pressed={muted}
          className={
            muted
              ? 'flex h-11 w-11 items-center justify-center rounded-full border border-[color:rgba(255,90,31,0.5)] bg-[rgba(255,90,31,0.12)] text-[color:var(--ember)]'
              : 'flex h-11 w-11 items-center justify-center rounded-full border border-[color:var(--hairline)] bg-white/[0.04] text-bone/75 hover:text-bone'
          }
        >
          <Icon path={muted ? MIC_OFF : MIC} size={19} />
        </button>

        {isVideo ? (
          <button
            type="button"
            onClick={toggleScreenShare}
            aria-label={screenSharing ? 'Stop sharing screen' : 'Share screen'}
            aria-pressed={screenSharing}
            data-testid="screen-share-toggle"
            className={
              screenSharing
                ? 'flex h-11 w-11 items-center justify-center rounded-full border border-[color:rgba(155,92,255,0.55)] bg-[rgba(155,92,255,0.16)] text-[color:var(--gem-violet)]'
                : 'flex h-11 w-11 items-center justify-center rounded-full border border-[color:var(--hairline)] bg-white/[0.04] text-bone/75 hover:text-bone'
            }
          >
            <Icon path={SCREEN} size={19} />
          </button>
        ) : null}

        {isVideo ? (
          <button
            type="button"
            onClick={toggleCamera}
            aria-label={cameraOn ? 'Turn camera off' : 'Turn camera on'}
            aria-pressed={!cameraOn}
            className={
              cameraOn
                ? 'flex h-11 w-11 items-center justify-center rounded-full border border-[color:var(--hairline)] bg-white/[0.04] text-bone/75 hover:text-bone'
                : 'flex h-11 w-11 items-center justify-center rounded-full border border-[color:rgba(255,90,31,0.5)] bg-[rgba(255,90,31,0.12)] text-[color:var(--ember)]'
            }
          >
            <Icon path={cameraOn ? VIDEO : CAM_OFF} size={19} />
          </button>
        ) : null}

        <button
          type="button"
          onClick={hangup}
          aria-label="Hang up"
          className="flex h-12 w-12 items-center justify-center rounded-full border border-[color:rgba(255,77,109,0.55)] bg-[rgba(255,77,109,0.16)] text-[color:var(--gem-crimson)] hover:brightness-110"
        >
          <Icon path={PHONE} size={21} />
        </button>
      </div>
    </div>
  );
}
