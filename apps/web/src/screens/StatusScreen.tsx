import { useEffect, useState } from 'react';
import { STORY_TTL_MS, type StoryGroupDTO } from '@voidlink/shared';
import { StoryComposer } from '../components/stories/StoryComposer';
import { StoryViewer } from '../components/stories/StoryViewer';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { GemIcon } from '../components/ui/GemIcon';
import { SkeletonRows } from '../components/ui/Skeleton';
import { formatLastSeen } from '../lib/format';
import { useScrollMemory } from '../hooks/useScrollMemory';
import { useAuthStore } from '../store/auth';
import { useStoriesStore } from '../store/stories';

function expiresIn(expiresAt: string): string {
  const left = Date.parse(expiresAt) - Date.now();
  if (left <= 0) return 'expiring';
  const hours = Math.floor(left / 3_600_000);
  if (hours >= 1) return `${hours}h left`;
  return `${Math.max(1, Math.floor(left / 60_000))}m left`;
}

interface GroupRowProps {
  group: StoryGroupDTO;
  isOwn: boolean;
  onOpen: (authorId: string) => void;
}

function GroupRow({ group, isOwn, onOpen }: GroupRowProps) {
  const latest = group.stories[group.stories.length - 1]!;
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(group.author.id)}
        className="group flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-white/[0.03] sm:px-5"
      >
        <Avatar
          name={group.author.displayName}
          src={group.author.avatarUrl ?? undefined}
          size="lg"
          gem={isOwn ? 'gold' : 'emerald'}
          storyRing={group.allViewed ? 'seen' : 'unseen'}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-bone/85">
            {isOwn ? 'Your status' : group.author.displayName}
          </p>
          <p className="mt-0.5 text-xs text-bone/60">
            {group.stories.length} {group.stories.length === 1 ? 'story' : 'stories'} ·{' '}
            {formatLastSeen(latest.createdAt)}
          </p>
        </div>
        <span className="shrink-0 text-right">
          <span className="block text-xs text-bone/60">{expiresIn(latest.expiresAt)}</span>
          {isOwn && latest.viewCount > 0 ? (
            <span className="mt-1 block text-xs text-[color:var(--titan-gold-300)]">
              {latest.viewCount} {latest.viewCount === 1 ? 'view' : 'views'}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

export function StatusScreen() {
  const me = useAuthStore((state) => state.user);
  const groups = useStoriesStore((state) => state.groups);
  const loading = useStoriesStore((state) => state.loading);
  const error = useStoriesStore((state) => state.error);
  const load = useStoriesStore((state) => state.load);
  const [composerOpen, setComposerOpen] = useState(false);
  const [viewingAuthor, setViewingAuthor] = useState<string | null>(null);
  const scrollRef = useScrollMemory<HTMLDivElement>('status');

  useEffect(() => {
    void load();
  }, [load]);

  // A story ring only means something for the story's lifetime; reload when the
  // tab returns so stale rings do not outlive their stories.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  const own = groups.find((group) => group.author.id === me?.id) ?? null;
  const others = groups.filter((group) => group.author.id !== me?.id);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="border-b border-[color:var(--hairline)] px-5 py-4 md:px-10">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between">
          <h1 className="font-display text-title font-semibold tracking-[-0.01em] text-bone">Status</h1>
          <Button size="sm" variant="gold" onClick={() => setComposerOpen(true)}>
            New story
          </Button>
        </div>
      </header>

      <div ref={scrollRef} data-testid="status-scroller" className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col pb-6">
        {error && groups.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[color:var(--hairline)] px-5 py-2">
            <p role="alert" className="text-xs text-[color:var(--ember)]">
              {error}
            </p>
            <Button size="sm" variant="ghost" loading={loading} onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : null}

        {error && groups.length === 0 && !loading ? (
          <div className="flex h-full min-h-[280px] items-center justify-center px-5 py-8">
            <div className="surface flex w-full max-w-sm flex-col items-center gap-3 px-6 py-8 text-center">
              <p role="alert" className="text-sm text-[color:var(--ember)]">
                {error}
              </p>
              <Button size="sm" variant="metal" loading={loading} onClick={() => void load()}>
                Try again
              </Button>
            </div>
          </div>
        ) : null}

        {loading && groups.length === 0 && !error ? (
          <SkeletonRows label="Loading stories" rows={4} className="pt-1" />
        ) : null}

        {!loading && !error && groups.length === 0 ? (
          <div className="flex h-full min-h-[280px] items-center justify-center px-5 py-8">
            <div className="surface flex w-full max-w-sm flex-col items-center px-6 py-8 text-center">
              <GemIcon gem="emerald" size={38} socket />
              <p className="mt-4 font-display text-lg font-semibold tracking-[-0.01em] text-bone/85">
                No stories yet
              </p>
              <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-bone/60">
                Post a photo, a video or a few words. It will stay for twenty-four hours.
              </p>
              <Button
                className="mt-5"
                size="sm"
                variant="metal"
                onClick={() => setComposerOpen(true)}
              >
                Post the first story
              </Button>
            </div>
          </div>
        ) : null}

        {groups.length > 0 ? (
          <>
            <div className="flex items-center gap-3 px-4 pb-1 pt-4 sm:px-5">
              <Avatar
                name={me?.displayName ?? 'You'}
                src={me?.avatarUrl ?? undefined}
                size="lg"
                gem="gold"
                storyRing={!own ? undefined : own.allViewed ? 'seen' : 'unseen'}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-bone/85">Your status</p>
                <p className="mt-0.5 text-xs text-bone/60">
                  {own
                    ? `${own.stories.length} ${own.stories.length === 1 ? 'story' : 'stories'} live`
                    : 'Tap to add a story'}
                </p>
              </div>
              {own ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setViewingAuthor(me?.id ?? null)}
                >
                  Open
                </Button>
              ) : null}
            </div>

            <ul className="divide-y divide-[color:var(--hairline)]" aria-label="Stories">
              {others.map((group) => (
                <GroupRow
                  key={group.author.id}
                  group={group}
                  isOwn={false}
                  onOpen={setViewingAuthor}
                />
              ))}
            </ul>

            {others.length === 0 ? (
              <div className="surface mx-5 my-6 flex flex-col items-center gap-3 px-5 py-6 text-center">
                <p className="text-sm text-bone/60">
                  Your contacts have not posted a story yet.
                </p>
                <Button size="sm" variant="metal" onClick={() => setComposerOpen(true)}>
                  Post a story
                </Button>
              </div>
            ) : null}

            <p className="px-5 py-4 text-center text-xs text-bone/60">
              Stories last {Math.round(STORY_TTL_MS / 3_600_000)} hours
            </p>
          </>
        ) : null}
        </div>
      </div>

      <StoryComposer open={composerOpen} onClose={() => setComposerOpen(false)} />
      {viewingAuthor ? (
        <StoryViewer
          groups={groups}
          initialAuthorId={viewingAuthor}
          onClose={() => setViewingAuthor(null)}
        />
      ) : null}
    </div>
  );
}
