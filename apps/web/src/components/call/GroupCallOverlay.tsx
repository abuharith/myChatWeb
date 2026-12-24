import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  COMPACT_CALL_QUERY,
  GROUP_GRID_COLUMNS,
  SHORT_CALL_QUERY,
  groupCallRows,
  groupCallSpans,
  type CallGridMode,
} from '../../lib/callGrid';
import { cn } from '../../lib/cn';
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

function gridModeNow(): CallGridMode {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'wide';
  try {
    if (window.matchMedia(COMPACT_CALL_QUERY).matches) return 'compact';
    if (window.matchMedia(SHORT_CALL_QUERY).matches) return 'short';
  } catch {
    return 'wide';
  }
  return 'wide';
}

/** Portrait phone stacks in two columns; a short viewport uses fewer rows. */
function useGridMode(): CallGridMode {
  const [mode, setMode] = useState<CallGridMode>(gridModeNow);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    let queries: MediaQueryList[];
    try {
      queries = [window.matchMedia(COMPACT_CALL_QUERY), window.matchMedia(SHORT_CALL_QUERY)];
    } catch {
      return;
    }
    const update = () => setMode(gridModeNow());
    update();
    for (const query of queries) query.addEventListener?.('change', update);
    return () => {
      for (const query of queries) query.removeEventListener?.('change', update);
    };
  }, []);

  return mode;
}

function Tile({ tile, span }: { tile: GroupTile; span: number }) {
  return (
    <div
      className={cn(
        'relative m-1 flex min-h-0 min-w-0 items-center justify-center overflow-hidden border bg-[#0b0710] sm:m-1.5',
        tile.isLocal
          ? 'border-[color:var(--hairline-strong)]'
          : 'border-[color:var(--hairline)]',
      )}
      style={{ gridColumn: `span ${span} / span ${span}` }}
      data-testid="group-tile"
    >
      {tile.video ? (
        <TrackMedia tile={tile} />
      ) : (
        <Avatar
          name={tile.name}
          size="lg"
          gem={tile.isLocal ? 'violet' : 'amber'}
          className="lg:scale-150"
        />
      )}
      {!tile.isLocal && tile.audio ? <TrackMedia tile={tile} audio /> : null}
      <div className="pointer-events-none absolute inset-x-2 bottom-2 flex min-w-0 items-center">
        <p className="flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-black/75 px-2 py-1 text-xs leading-none text-bone/90">
          <span className="truncate">{tile.name}</span>
          {!tile.micEnabled ? (
            <span
              className="flex shrink-0 items-center text-[color:var(--ember)]"
              title="Mic off"
            >
              <CallIcon name="micOff" size={14} />
              <span className="sr-only">Mic off</span>
            </span>
          ) : null}
          {tile.screenSharing ? (
            <span
              className="flex shrink-0 items-center text-[color:var(--gem-violet)]"
              title="Sharing screen"
            >
              <CallIcon name="screen" size={14} />
              <span className="sr-only">Sharing screen</span>
            </span>
          ) : null}
        </p>
      </div>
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
  const mode = useGridMode();
  const rows = groupCallRows(tiles.length, mode);
  const spans = groupCallSpans(rows);
  const stateWord = connected
    ? `${tiles.length} connected`
    : phase === 'outgoing'
      ? 'Ringing…'
      : 'Connecting…';

  return (
    <div
      className="fixed inset-0 z-[75] flex flex-col bg-[var(--void-black)] pb-[var(--safe-bottom)] pt-[var(--safe-top)]"
      data-testid="group-call"
      data-room={call?.id}
    >
      <div className="flex items-center justify-between border-b border-[color:var(--hairline)] px-4 py-3 sm:px-6">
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
        className="grid min-h-0 flex-1 overflow-y-auto p-1 sm:p-1.5"
        data-testid="group-grid"
        data-rows={rows.join('-')}
        style={{
          // The grid has no gap: every tile carries its own margin instead, so
          // the sixty tracks are never eaten by gutters inside a spanning tile.
          gridTemplateColumns: `repeat(${GROUP_GRID_COLUMNS}, minmax(0, 1fr))`,
          // A tile never gets shorter than 6.5rem: on a very short viewport the
          // grid scrolls instead of squashing names onto avatars.
          gridTemplateRows: rows.length
            ? `repeat(${rows.length}, minmax(6.5rem, 1fr))`
            : undefined,
        }}
      >
        {tiles.map((tile, index) => (
          <Tile
            key={tile.identity}
            tile={tile}
            span={spans[index] ?? GROUP_GRID_COLUMNS}
          />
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
