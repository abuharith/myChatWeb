import { useEffect, useRef, useState, type RefObject } from 'react';
import { formatElapsed } from '../../lib/format';
import { useCallStore } from '../../store/call';
import { useGroupCallStore, type GroupTile } from '../../store/groupCall';
import { Avatar } from '../ui/Avatar';
import { CallControl, CallControlsBar, CallIcon, EndCallButton } from './CallControls';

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
      <p className="absolute bottom-2 left-2 flex items-center gap-2 bg-black/55 px-2 py-1 text-xs text-bone/85">
        <span className="truncate">{tile.name}</span>
        {!tile.micEnabled ? <span className="text-[color:var(--ember)]">Mic off</span> : null}
        {tile.screenSharing ? (
          <span className="text-[color:var(--gem-violet)]">Sharing screen</span>
        ) : null}
      </p>
    </div>
  );
}

/**
 * The group call surface. Every participant is a tile fed by LiveKit's own
 * tracks; the controls publish mute/camera/screen state to the room, and
 * hanging up leaves the call without ending it for the others. It uses the same
 * worded controls as a direct call.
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
  const stateWord = connected
    ? `${tiles.length} connected`
    : phase === 'outgoing'
      ? 'Ringing…'
      : 'Connecting…';

  return (
    <div
      className="fixed inset-0 z-[75] flex flex-col bg-[rgba(5,3,10,0.94)]"
      data-testid="group-call"
      data-room={call?.id}
    >
      <div className="flex items-center justify-between border-b border-[color:var(--hairline)] px-4 py-3">
        <div>
          <h2 className="font-display text-base tracking-[0.06em] text-bone">Group call</h2>
          <p className="mt-0.5 flex items-center gap-2 text-sm text-bone/75">
            {connected ? (
              <span data-testid="group-timer">{formatElapsed(elapsed)}</span>
            ) : (
              <span data-testid="group-state">{stateWord}</span>
            )}
            {connected ? <span>{stateWord}</span> : null}
          </p>
        </div>
        {error ? (
          <p role="alert" className="max-w-[60%] text-right text-sm text-[color:var(--ember)]">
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

      <CallControlsBar
        end={<EndCallButton label="Leave call" testId="group-hangup" onClick={hangup} />}
      >
        <CallControl
          icon={<CallIcon name={muted ? 'micOff' : 'mic'} />}
          label={muted ? 'Unmute' : 'Mute'}
          tone={muted ? 'ember' : 'normal'}
          testId="group-mute"
          onClick={toggleMute}
        />

        {isVideo ? (
          <CallControl
            icon={<CallIcon name={cameraOn ? 'video' : 'videoOff'} />}
            label={cameraOn ? 'Video off' : 'Video on'}
            tone={cameraOn ? 'normal' : 'ember'}
            testId="group-camera"
            onClick={toggleCamera}
          />
        ) : null}

        {isVideo ? (
          <CallControl
            icon={<CallIcon name="screen" />}
            label={screenSharing ? 'Stop share' : 'Share screen'}
            tone={screenSharing ? 'violet' : 'normal'}
            testId="group-screen"
            onClick={toggleScreenShare}
          />
        ) : null}
      </CallControlsBar>
    </div>
  );
}
