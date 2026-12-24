import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { ConnectionQuality } from '@voidlink/shared';
import { formatElapsed } from '../../lib/format';
import { claimRingtone } from '../../lib/ringLeader';
import { startRingtone, stopRingtone } from '../../lib/ringtone';
import { peerName, useCallStore } from '../../store/call';
import { requestCall } from '../../store/precall';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { GemIcon } from '../ui/GemIcon';
import { CallControl, CallControlsBar, CallIcon, EndCallButton } from './CallControls';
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

const PIP = 'M3.5 5.5h17v13h-17zM12.5 12.5h6v4h-6z';

/** The visible word for the call phase; the answered call shows the timer. */
function statusText(phase: string): string {
  if (phase === 'outgoing') return 'Ringing…';
  if (phase === 'connecting') return 'Connecting…';
  return '';
}

/** What a screen reader hears when the phase changes (never the ticking clock). */
function liveStatusText(phase: string, name: string): string {
  if (phase === 'outgoing') return `Calling ${name}`;
  if (phase === 'connecting') return 'Connecting';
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
  const spoken = stats
    ? `${tone.label}, ${Math.round(stats.rtt)} milliseconds round trip, ${(stats.loss * 100).toFixed(1)} percent packet loss`
    : tone.label;
  return (
    <span
      className="inline-flex items-center gap-1.5"
      title={`Connection quality: ${tone.label}${detail}`}
      aria-label={`Connection quality: ${spoken}`}
    >
      <span
        aria-hidden
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: tone.color }}
      />
      <span aria-hidden>Connection: {tone.label}</span>
    </span>
  );
}

function CallStatusLine({
  phase,
  name,
  quality,
  qualityStats,
  elapsed,
  align = 'center',
}: {
  phase: string;
  name: string;
  quality: ConnectionQuality;
  qualityStats: { rtt: number; loss: number } | null;
  elapsed: number;
  align?: 'center' | 'start';
}) {
  const center = align === 'center';
  const visible = phase === 'active' ? formatElapsed(elapsed) : statusText(phase);
  return (
    <div
      className={
        center ? 'flex flex-col items-center gap-1.5' : 'flex flex-col items-start gap-1.5'
      }
    >
      <p className="flex flex-wrap items-center justify-center gap-2 text-sm text-bone/75">
        {visible ? <span data-testid="call-timer">{visible}</span> : null}
        {phase === 'active' ? <QualityBadge quality={quality} stats={qualityStats} /> : null}
      </p>
      <span role="status" aria-live="polite" className="sr-only" data-testid="call-status-live">
        {phase === 'active' ? 'Connected' : liveStatusText(phase, name)}
      </span>
      {phase === 'active' && quality === 'POOR' ? (
        <p
          role="status"
          data-testid="weak-connection"
          className="max-w-[16rem] border border-[color:rgba(255,90,31,0.4)] bg-black/60 px-3 py-1.5 text-center text-sm text-[color:var(--ember)]"
        >
          Weak connection. Your call may freeze or cut out.
        </p>
      ) : null}
    </div>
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
  const endedCall = useCallStore((state) => state.endedCall);
  const groupCalls = useCallStore((state) => state.groupCalls);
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
              className="mt-1 min-h-11 px-2 font-mono text-xs uppercase tracking-[0.14em] text-bone/70 hover:text-bone"
            >
              Dismiss
            </button>
          </div>
        </div>
      );
    }
    if (!endedReason) return null;
    // A corner note, not a screen: the call phase is already idle, so a new
    // call can ring and start while this is still visible. "Call again" stays
    // for the same ten seconds as the note.
    const groupRejoin =
      endedCall?.scope === 'GROUP' ? (groupCalls[endedCall.conversationId] ?? null) : null;
    const callAgain =
      endedCall && endedCall.scope === 'GROUP'
        ? groupRejoin
          ? () =>
              requestCall({
                type: 'join',
                call: groupRejoin,
                title: endedCall.title,
              })
          : null
        : endedCall
          ? () =>
              requestCall({
                type: 'start',
                conversationId: endedCall.conversationId,
                kind: endedCall.kind,
                scope: endedCall.scope,
                title: endedCall.title,
              })
          : null;
    return (
      <div className="pointer-events-none fixed bottom-[calc(5.75rem+env(safe-area-inset-bottom))] right-3 z-[75] w-[min(22rem,calc(100vw-1.5rem))] md:bottom-5 md:right-5">
        <div
          role="status"
          className="glass-heavy chamfer pointer-events-auto flex flex-wrap items-center gap-3 border border-[color:var(--hairline)] p-3.5"
        >
          <GemIcon gem="crimson" size={22} className="shrink-0 opacity-80" />
          <div className="min-w-0 flex-1">
            <p className="text-sm text-bone">Call ended</p>
            <p className="mt-0.5 text-sm text-bone/70">{endedReasonLabel(endedReason)}</p>
          </div>
          <div className="flex items-center gap-2">
            {callAgain ? (
              <Button variant="metal" size="md" className="min-h-11" onClick={callAgain}>
                {endedCall?.scope === 'GROUP' ? 'Rejoin' : 'Call again'}
              </Button>
            ) : null}
            <Button variant="metal" size="md" className="min-h-11" onClick={dismiss}>
              Close
            </Button>
          </div>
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

  return (
    <div
      className="fixed inset-0 z-[75] flex flex-col bg-[var(--void-black)] pb-[var(--safe-bottom)] pt-[var(--safe-top)]"
      data-testid="call-overlay"
    >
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
          <div
            className="relative flex h-full flex-col items-center justify-center gap-5 px-6 py-10 sm:gap-6"
            data-testid="call-stage"
          >
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'radial-gradient(55% 50% at 50% 42%, rgba(75,29,122,0.4), rgba(5,3,10,0) 72%)',
              }}
            />
            <div className="relative scale-[1.35] sm:scale-150 lg:scale-[1.85]">
              <div
                aria-hidden
                className="absolute inset-0 animate-pulse blur-2xl"
                style={{
                  background:
                    'radial-gradient(circle, rgba(155,92,255,0.35), transparent 70%)',
                }}
              />
              <Avatar name={name} size="xl" gem="violet" />
            </div>
            <div className="relative text-center">
              <h2 className="font-display text-2xl tracking-[0.08em] text-bone sm:text-3xl lg:text-4xl">
                {name}
              </h2>
              <CallStatusLine
                phase={phase}
                name={name}
                quality={quality}
                qualityStats={qualityStats}
                elapsed={elapsed}
              />
            </div>
          </div>
        ) : (
          <div className="absolute left-4 top-4 max-w-[calc(100%-5.5rem)] border border-[color:var(--hairline)] bg-black/40 px-3 py-1.5">
            <p className="font-display text-sm tracking-[0.06em] text-bone">{name}</p>
            <CallStatusLine
              phase={phase}
              name={name}
              quality={quality}
              qualityStats={qualityStats}
              elapsed={elapsed}
              align="start"
            />
          </div>
        )}

        {hasRemoteVideo ? (
          <button
            type="button"
            onClick={() => void togglePip()}
            aria-label={pipActive ? 'Exit picture in picture' : 'Picture in picture'}
            aria-pressed={pipActive}
            data-testid="pip-toggle"
            className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full border border-[color:var(--hairline)] bg-black/50 text-bone/75 hover:text-bone"
          >
            <Icon path={PIP} size={18} />
          </button>
        ) : null}

        {(isVideo || screenSharing) && (localStream || screenStream) ? (
          <div
            className="absolute bottom-4 right-4 w-32 overflow-hidden border border-[color:var(--hairline-strong)] bg-black shadow-[var(--shadow-plate)] sm:bottom-6 sm:right-6 sm:w-48 lg:w-56"
            data-testid="local-tile"
          >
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
          <p
            role="alert"
            className="absolute bottom-4 left-4 max-w-[calc(100%-10rem)] bg-black/70 px-3 py-1.5 text-sm text-[color:var(--ember)]"
          >
            {error}
          </p>
        ) : null}
      </div>

      <CallControlsBar end={<EndCallButton label="End call" testId="call-end" onClick={hangup} />}>
        <CallControl
          icon={<CallIcon name={muted ? 'micOff' : 'mic'} />}
          label={muted ? 'Unmute' : 'Mute'}
          tone={muted ? 'ember' : 'normal'}
          testId="call-mute"
          onClick={toggleMute}
        />

        {isVideo ? (
          <CallControl
            icon={<CallIcon name={cameraOn ? 'video' : 'videoOff'} />}
            label={cameraOn ? 'Video off' : 'Video on'}
            tone={cameraOn ? 'normal' : 'ember'}
            testId="call-camera"
            onClick={toggleCamera}
          />
        ) : null}

        {isVideo ? (
          <CallControl
            icon={<CallIcon name="screen" />}
            label={screenSharing ? 'Stop share' : 'Share screen'}
            tone={screenSharing ? 'violet' : 'normal'}
            testId="screen-share-toggle"
            onClick={toggleScreenShare}
          />
        ) : null}
      </CallControlsBar>
    </div>
  );
}
