import { useCallback, useEffect, useRef, useState } from 'react';
import type { CallDTO, CallHistoryPage } from '@voidlink/shared';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { GemIcon } from '../components/ui/GemIcon';
import { SkeletonRows } from '../components/ui/Skeleton';
import { api } from '../lib/api';
import { cn } from '../lib/cn';
import { formatDay, formatTime } from '../lib/format';
import { useScrollMemory } from '../hooks/useScrollMemory';
import { useAuthStore } from '../store/auth';
import { useCallStore } from '../store/call';
import { useNotificationStore } from '../store/notifications';
import { requestCall } from '../store/precall';

const PAGE_SIZE = 30;

function outcomeOf(call: CallDTO, viewerId: string | undefined): string {
  const outgoing = call.initiatorId === viewerId;
  if (call.status === 'MISSED') return outgoing ? 'No answer' : 'Missed';
  if (call.status === 'DECLINED') return outgoing ? 'Declined' : 'You declined';
  if (call.status === 'BUSY') return 'Busy';
  if (call.status === 'FAILED') return 'Failed';
  if (call.status === 'RINGING' || call.status === 'ACTIVE') return 'In progress';
  return outgoing ? 'Outgoing' : 'Incoming';
}

function durationOf(seconds: number | null): string | null {
  if (seconds === null) return null;
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

function KindIcon({ kind, size = 11 }: { kind: CallDTO['kind']; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      {kind === 'VIDEO' ? (
        <path
          d="M3.5 7.5h9v9h-9zM12.5 10.5l5-3v9l-5-3"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="M6 4.5h2.5l1.1 3-1.7 1.2a10 10 0 0 0 5.4 5.4l1.2-1.7 3 1.1V16a1.7 1.7 0 0 1-1.9 1.7A13.7 13.7 0 0 1 4.3 6.4 1.7 1.7 0 0 1 6 4.5Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

export function CallsScreen({ onFindSomeone }: { onFindSomeone?: () => void } = {}) {
  const me = useAuthStore((state) => state.user);
  const phase = useCallStore((state) => state.phase);
  const endedReason = useCallStore((state) => state.endedReason);
  const unreadCalls = useNotificationStore((state) => state.unreadCount);
  const markCallsRead = useNotificationStore((state) => state.markAllRead);
  const [calls, setCalls] = useState<CallDTO[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useScrollMemory<HTMLDivElement>('calls');

  const load = useCallback(async (before?: string) => {
    if (before) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const query = `limit=${PAGE_SIZE}${before ? `&before=${encodeURIComponent(before)}` : ''}`;
      const page = await api.get<CallHistoryPage>(`/v1/calls?${query}`);
      setCalls((previous) => (before ? [...previous, ...page.calls] : page.calls));
      setCursor(page.nextCursor);
      setHasMore(page.hasMore);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load calls');
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Opening Calls is reading them; a miss that lands while this tab is open is
  // cleared too, since its row is already on screen.
  useEffect(() => {
    if (unreadCalls > 0) void markCallsRead();
  }, [unreadCalls, markCallsRead]);

  // A finished call belongs in the ledger right away, including one redialed
  // from this screen; reload once the "Call ended" note appears.
  const previousEnded = useRef(endedReason);
  useEffect(() => {
    if (previousEnded.current !== endedReason && endedReason) void load();
    previousEnded.current = endedReason;
  }, [endedReason, load]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="border-b border-[color:var(--hairline)] px-5 py-4 md:px-10">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between">
          <div>
            <h1 className="font-display text-title font-semibold tracking-[-0.01em] text-bone">Calls</h1>
          </div>
          <Button
            size="sm"
            variant="ghost"
            loading={loading || loadingMore}
            onClick={() => void load()}
          >
            Refresh
          </Button>
        </div>
      </header>

      <div ref={scrollRef} data-testid="calls-scroller" className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col pb-6">
        {error && calls.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
            <p role="alert" className="text-sm text-[color:var(--ember)]">
              {error}
            </p>
            <Button size="sm" variant="metal" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : null}

        {error && calls.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[color:var(--hairline)] px-5 py-2">
            <p role="alert" className="text-xs text-[color:var(--ember)]">
              {error}
            </p>
            <Button size="sm" variant="ghost" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : null}

        {!error && loading && calls.length === 0 ? (
          <SkeletonRows label="Loading calls" rows={5} className="pt-1" />
        ) : null}

        {!error && !loading && calls.length === 0 ? (
          <div className="flex h-full min-h-[280px] items-center justify-center px-5 py-8">
            <div className="surface flex w-full max-w-sm flex-col items-center px-6 py-8 text-center">
              <GemIcon gem="violet" size={38} socket />
              <p className="mt-4 font-display text-lg font-semibold tracking-[-0.01em] text-bone/85">
                No calls yet
              </p>
              <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-bone/60">
                Start a voice or video call from a chat. It will show up here.
              </p>
              {onFindSomeone ? (
                <Button className="mt-5" size="sm" variant="gold" onClick={onFindSomeone}>
                  Go to chats
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {calls.length > 0 ? (
          <ul className="divide-y divide-[color:var(--hairline)]" aria-label="Recent calls">
            {calls.map((call) => {
              const outgoing = call.initiatorId === me?.id;
              const peer =
                call.participants.find((participant) => participant.userId !== me?.id) ??
                call.participants[0] ??
                null;
              const name = peer?.displayName ?? 'Unknown';
              const outcome = outcomeOf(call, me?.id);
              const duration = durationOf(call.durationSeconds);
              const missed = call.status === 'MISSED';
              const busy = phase !== 'idle';
              // The call's own scope says which transport to use: groups go to
              // LiveKit, direct calls to the peer connection.
              const callable = !busy;
              const unavailableReason = busy ? 'Finish the current call first' : null;
              const kindLabel = call.kind === 'VIDEO' ? 'video' : 'audio';

              return (
                <li key={call.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!callable) return;
                      requestCall({
                        type: 'start',
                        conversationId: call.conversationId,
                        kind: call.kind,
                        scope: call.scope,
                        title: name,
                      });
                    }}
                    aria-disabled={!callable}
                    title={unavailableReason ?? undefined}
                    aria-label={
                      unavailableReason
                        ? `${name}, ${kindLabel} call: ${unavailableReason}`
                        : `Call back ${name}, ${kindLabel} call, ${outcome}`
                    }
                    className={cn(
                      'group flex w-full items-center gap-3 px-4 py-3 text-left transition-colors sm:px-5',
                      callable ? 'hover:bg-white/[0.03]' : 'cursor-not-allowed opacity-50',
                    )}
                  >
                    <div className="relative shrink-0">
                      <Avatar
                        name={name}
                        src={peer?.avatarUrl ?? undefined}
                        size="md"
                        gem={outgoing ? 'amber' : 'azure'}
                      />
                      <span
                        className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full border border-[color:var(--hairline)] bg-[#0b0710] text-bone/55"
                        role="img"
                        aria-label={call.kind === 'VIDEO' ? 'Video call' : 'Audio call'}
                      >
                        <KindIcon kind={call.kind} />
                      </span>
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-bone/85">{name}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-xs text-bone/60">
                        <span className={cn(missed && 'text-[color:var(--ember)]')}>
                          {outcome}
                        </span>
                        {duration ? (
                          <>
                            <span aria-hidden>·</span>
                            <span>{duration}</span>
                          </>
                        ) : null}
                      </p>
                    </div>

                    <div className="shrink-0 text-right">
                      <p className="text-xs tabular-nums text-bone/65">
                        {formatTime(call.startedAt)}
                      </p>
                      <p className="text-xs text-bone/60">{formatDay(call.startedAt)}</p>
                    </div>

                    <span
                      aria-hidden
                      className="ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[color:var(--hairline)] text-bone/55 transition-colors group-hover:border-[color:var(--titan-gold-500)] group-hover:text-[color:var(--titan-gold-300)]"
                    >
                      <KindIcon kind={call.kind} size={14} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}

        {hasMore ? (
          <div className="flex justify-center px-4 py-5">
            <Button
              size="sm"
              variant="ghost"
              loading={loadingMore}
              disabled={loading}
              onClick={() => cursor && void load(cursor)}
            >
              Load older calls
            </Button>
          </div>
        ) : null}
        </div>
      </div>
    </div>
  );
}
