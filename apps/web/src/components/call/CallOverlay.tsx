import { useEffect, useRef, useState } from 'react';
import type { ConnectionQuality } from '@voidlink/shared';
import { formatElapsed } from '../../lib/format';
import { startRingtone, stopRingtone } from '../../lib/ringtone';
import { peerName, useCallStore } from '../../store/call';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { GemIcon } from '../ui/GemIcon';

function Video({
  stream,
  muted,
  mirrored,
  className,
}: {
  stream: MediaStream | null;
  muted: boolean;
  mirrored?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);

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
      ref={ref}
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
const MIC = 'M12 3.5a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-5 0V6A2.5 2.5 0 0 1 12 3.5ZM6.5 11a5.5 5.5 0 0 0 11 0M12 16.5V20';
const MIC_OFF = 'M4 4l16 16M9.5 6.5V6a2.5 2.5 0 0 1 5 0v5a2.5 2.5 0 0 1-.7 1.8M6.5 11a5.5 5.5 0 0 0 8.4 4.7M12 16.5V20';
const CAM_OFF = 'M4 4l16 16M3.5 7.5h9v2M14.5 10.5l3-2v7l-3-1.5M12.5 16.5h-9v-9';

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

const QUALITY_TONES: Record<
  ConnectionQuality,
  { label: string; color: string } | null
> = {
  EXCELLENT: { label: 'Excellent', color: 'var(--gem-emerald)' },
  GOOD: { label: 'Good', color: 'var(--gem-emerald)' },
  FAIR: { label: 'Fair', color: 'var(--gem-amber)' },
  POOR: { label: 'Poor', color: 'var(--gem-crimson)' },
  UNKNOWN: null,
};

function QualityBadge({ quality }: { quality: ConnectionQuality }) {
  const tone = QUALITY_TONES[quality];
  if (!tone) return null;
  return (
    <span
      className="inline-flex items-center gap-1.5"
      title={`Connection quality: ${tone.label}`}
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
  const muted = useCallStore((state) => state.muted);
  const cameraOn = useCallStore((state) => state.cameraOn);
  const error = useCallStore((state) => state.error);
  const endedReason = useCallStore((state) => state.endedReason);
  const answeredAtMs = useCallStore((state) => state.answeredAtMs);
  const quality = useCallStore((state) => state.quality);
  const elapsed = useElapsed(answeredAtMs);
  const accept = useCallStore((state) => state.accept);
  const decline = useCallStore((state) => state.decline);
  const hangup = useCallStore((state) => state.hangup);
  const dismiss = useCallStore((state) => state.dismiss);
  const toggleMute = useCallStore((state) => state.toggleMute);
  const toggleCamera = useCallStore((state) => state.toggleCamera);

  // Ring only while the invitation is on screen; a late call:ended, an accept,
  // a decline or the ring expiring all leave this phase and stop the sound.
  useEffect(() => {
    if (phase !== 'incoming' || !incoming) return;
    startRingtone();
    const remaining = Date.parse(incoming.expiresAt) - Date.now();
    const expiry = Number.isFinite(remaining)
      ? setTimeout(stopRingtone, Math.max(0, remaining))
      : null;
    return () => {
      if (expiry) clearTimeout(expiry);
      stopRingtone();
    };
  }, [phase, incoming]);

  if (phase === 'incoming' && incoming) {
    return (
      <div className="fixed bottom-5 right-5 z-[75] w-[min(20rem,calc(100vw-2.5rem))]">
        <div className="glass-heavy chamfer border border-[color:var(--hairline)] p-4 shadow-[var(--shadow-plate)]">
          <p className="text-inscribed">Incoming {incoming.kind === 'VIDEO' ? 'video' : 'voice'} call</p>
          <div className="mt-3 flex items-center gap-3">
            <Avatar
              name={incoming.from.displayName}
              src={incoming.from.avatarUrl ?? undefined}
              size="lg"
              gem="violet"
              presence="online"
            />
            <div className="min-w-0">
              <p className="truncate font-display text-lg tracking-[0.05em] text-bone">
                {incoming.from.displayName}
              </p>
              <p className="font-mono text-[0.62rem] text-bone/40">@{incoming.from.username}</p>
            </div>
          </div>
          <div className="mt-4 flex gap-2">
            <Button variant="primary" size="sm" block onClick={() => void accept()}>
              Accept
            </Button>
            <Button variant="danger" size="sm" block onClick={decline}>
              Decline
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (phase === 'ended') {
    return (
      <div className="fixed inset-0 z-[75] flex items-center justify-center p-4">
        <div className="absolute inset-0 bg-[rgba(5,3,10,0.72)] backdrop-blur-sm" aria-hidden />
        <div className="glass-heavy chamfer relative z-10 w-full max-w-sm border border-[color:var(--hairline)] p-6 text-center">
          <GemIcon gem="crimson" size={34} className="mx-auto opacity-80" />
          <h2 className="mt-3 font-display text-xl tracking-[0.08em] text-bone">Call ended</h2>
          <p className="mt-1 font-mono text-[0.65rem] uppercase tracking-[0.14em] text-bone/40">
            {endedReason?.toLowerCase() ?? 'hangup'}
          </p>
          <Button variant="metal" size="sm" className="mt-5" onClick={dismiss}>
            Close
          </Button>
        </div>
      </div>
    );
  }

  if (phase === 'idle') {
    if (!error) return null;
    return (
      <div className="fixed bottom-5 right-5 z-[75] w-[min(22rem,calc(100vw-2.5rem))]">
        <div className="glass-heavy chamfer border border-[color:rgba(255,90,31,0.35)] p-3.5">
          <p className="text-xs text-[color:var(--ember)]">{error}</p>
          <button
            type="button"
            onClick={dismiss}
            className="mt-2 font-mono text-[0.6rem] uppercase tracking-[0.14em] text-bone/50 hover:text-bone"
          >
            Dismiss
          </button>
        </div>
      </div>
    );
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
                style={{ background: 'radial-gradient(circle, rgba(155,92,255,0.28), transparent 70%)' }}
              />
              <Avatar name={name} size="xl" gem="violet" />
            </div>
            <div className="text-center">
              <h2 className="font-display text-2xl tracking-[0.08em] text-bone">{name}</h2>
              <p className="mt-1 flex flex-wrap items-center justify-center gap-2 font-mono text-[0.65rem] uppercase tracking-[0.16em] text-bone/45">
                {status ? <span>{status}</span> : null}
                {phase === 'active' ? <QualityBadge quality={quality} /> : null}
              </p>
            </div>
          </div>
        ) : (
          <div className="absolute left-4 top-4 border border-[color:var(--hairline)] bg-black/40 px-3 py-1.5">
            <p className="font-display text-sm tracking-[0.06em] text-bone">{name}</p>
            <p className="flex items-center gap-2 font-mono text-[0.58rem] uppercase tracking-[0.14em] text-bone/50">
              {status ? <span>{status}</span> : null}
              {phase === 'active' ? <QualityBadge quality={quality} /> : null}
            </p>
          </div>
        )}

        {isVideo && localStream ? (
          <div className="absolute bottom-24 right-4 w-32 overflow-hidden border border-[color:var(--hairline-strong)] bg-black/60 shadow-[var(--shadow-plate)] sm:w-44">
            <Video
              stream={localStream}
              muted
              mirrored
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
