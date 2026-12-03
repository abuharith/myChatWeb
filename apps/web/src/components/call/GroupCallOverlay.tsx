import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { formatElapsed } from '../../lib/format';
import { useCallStore } from '../../store/call';
import { useGroupCallStore, type GroupTile } from '../../store/groupCall';
import { Avatar } from '../ui/Avatar';

/** Whole seconds since the room connected, re-rendering once a second. */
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

/**
 * Attaches a LiveKit track to a media element. The SDK owns the element's
 * `srcObject`, so it is attached and detached rather than assigned.
 */
function TrackMedia({ tile, audio = false }: { tile: GroupTile; audio?: boolean }) {
  const ref = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const track = audio ? tile.audio : tile.video;

  useEffect(() => {
    const element = ref.current;
    if (!element || !track) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [track]);

  if (audio) {
    return (
      <audio ref={ref as RefObject<HTMLAudioElement>} autoPlay data-testid="group-audio" />
    );
  }

  return (
    <video
      ref={ref as RefObject<HTMLVideoElement>}
      autoPlay
      playsInline
      muted={tile.isLocal}
      data-testid="group-video"
      className="h-full w-full object-cover"
      style={tile.isLocal && !tile.screenSharing ? { transform: 'scaleX(-1)' } : undefined}
    />
  );
}

function Tile({ tile }: { tile: GroupTile }) {
  return (
    <div
      className="relative flex min-h-0 items-center justify-center overflow-hidden border border-[color:var(--hairline)] bg-black/60"
      data-testid="group-tile"
    >
      {tile.video ? (
        <TrackMedia tile={tile} />
      ) : (
        <Avatar name={tile.name} size="lg" gem={tile.isLocal ? 'violet' : 'amber'} />
      )}
      {!tile.isLocal && tile.audio ? <TrackMedia tile={tile} audio /> : null}
      <p className="absolute bottom-2 left-2 flex items-center gap-2 bg-black/55 px-2 py-1 font-mono text-[0.58rem] uppercase tracking-[0.12em] text-bone/80">
        <span className="truncate">{tile.name}</span>
        {!tile.micEnabled ? <span className="text-[color:var(--ember)]">muted</span> : null}
        {tile.screenSharing ? (
          <span className="text-[color:var(--gem-violet)]">sharing</span>
        ) : null}
      </p>
    </div>
  );
}

function Control({
  label,
  pressed,
  active,
  testId,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  active?: boolean;
  testId?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      data-testid={testId}
      className={
        active
          ? 'flex h-11 w-11 items-center justify-center rounded-full border border-[color:rgba(155,92,255,0.55)] bg-[rgba(155,92,255,0.16)] text-[color:var(--gem-violet)]'
          : 'flex h-11 w-11 items-center justify-center rounded-full border border-[color:var(--hairline)] bg-white/[0.04] text-bone/75 hover:text-bone'
      }
    >
      {children}
    </button>
  );
}

/**
 * The group call surface. Every participant is a tile fed by LiveKit's own
 * tracks; the controls publish mute/camera/screen state to the room, and
 * hanging up leaves the call without ending it for the others.
 */
export function GroupCallOverlay() {
  const call = useCallStore((state) => state.call);
  const phase = useCallStore((state) => state.phase);
  const hangup = useCallStore((state) => state.hangup);

  const tiles = useGroupCallStore((state) => state.tiles);
  const connected = useGroupCallStore((state) => state.connected);
  const muted = useGroupCallStore((state) => state.muted);
  const cameraOn = useGroupCallStore((state) => state.cameraOn);
  const screenSharing = useGroupCallStore((state) => state.screenSharing);
  const error = useGroupCallStore((state) => state.error);
  const answeredAtMs = useGroupCallStore((state) => state.answeredAtMs);
  const toggleMute = useGroupCallStore((state) => state.toggleMute);
  const toggleCamera = useGroupCallStore((state) => state.toggleCamera);
  const toggleScreenShare = useGroupCallStore((state) => state.toggleScreenShare);

  const isVideo = call?.kind === 'VIDEO';
  const elapsed = useElapsed(answeredAtMs);
  const columns = tiles.length <= 1 ? 1 : tiles.length <= 4 ? 2 : 3;

  return (
    <div
      className="fixed inset-0 z-[75] flex flex-col bg-[rgba(5,3,10,0.94)]"
      data-testid="group-call"
      data-room={call?.id}
    >
      <div className="flex items-center justify-between border-b border-[color:var(--hairline)] px-4 py-3">
        <div>
          <h2 className="font-display text-base tracking-[0.06em] text-bone">Group call</h2>
          <p className="flex items-center gap-2 font-mono text-[0.6rem] uppercase tracking-[0.14em] text-bone/45">
            {connected ? (
              <span data-testid="group-timer">{formatElapsed(elapsed)}</span>
            ) : (
              <span>{phase === 'outgoing' ? 'Ringing…' : 'Connecting…'}</span>
            )}
            <span>{tiles.length} connected</span>
          </p>
        </div>
        {error ? (
          <p className="max-w-[60%] text-right text-xs text-[color:var(--ember)]">
            {error}
          </p>
        ) : null}
      </div>

      <div
        className="grid min-h-0 flex-1 gap-2 overflow-hidden p-2"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      >
        {tiles.map((tile) => (
          <Tile key={tile.identity} tile={tile} />
        ))}
      </div>

      <div className="flex items-center justify-center gap-3 border-t border-[color:var(--hairline)] bg-[rgba(9,5,16,0.8)] px-4 py-4">
        <Control
          label={muted ? 'Unmute microphone' : 'Mute microphone'}
          pressed={muted}
          active={muted}
          testId="group-mute"
          onClick={toggleMute}
        >
          <span aria-hidden className="text-sm">
            {muted ? 'Mic off' : 'Mic'}
          </span>
        </Control>

        {isVideo ? (
          <Control
            label={cameraOn ? 'Turn camera off' : 'Turn camera on'}
            pressed={!cameraOn}
            active={!cameraOn}
            testId="group-camera"
            onClick={toggleCamera}
          >
            <span aria-hidden className="text-sm">
              {cameraOn ? 'Cam' : 'Cam off'}
            </span>
          </Control>
        ) : null}

        {isVideo ? (
          <Control
            label={screenSharing ? 'Stop sharing screen' : 'Share screen'}
            pressed={screenSharing}
            active={screenSharing}
            testId="group-screen"
            onClick={toggleScreenShare}
          >
            <span aria-hidden className="text-sm">
              {screenSharing ? 'Stop' : 'Share'}
            </span>
          </Control>
        ) : null}

        <button
          type="button"
          onClick={hangup}
          aria-label="Leave call"
          data-testid="group-hangup"
          className="flex h-12 w-12 items-center justify-center rounded-full border border-[color:rgba(255,77,109,0.55)] bg-[rgba(255,77,109,0.16)] text-[color:var(--gem-crimson)] hover:brightness-110"
        >
          <span aria-hidden className="font-mono text-[0.6rem] uppercase tracking-[0.1em]">
            Leave
          </span>
        </button>
      </div>
    </div>
  );
}
