import { useCallback, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  STORY_DEFAULT_DURATION_MS,
  type StoryDTO,
  type StoryGroupDTO,
  type StoryViewsDTO,
} from '@voidlink/shared';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { cn } from '../../lib/cn';
import { formatLastSeen } from '../../lib/format';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { useAuthStore } from '../../store/auth';
import { useStoriesStore } from '../../store/stories';
import { useEffectiveReducedMotion } from '../../store/ui';

const BACKGROUNDS: Record<string, string> = {
  emerald:
    'radial-gradient(120% 120% at 25% 15%, rgba(28,120,96,0.9), rgba(7,14,12,0.98) 70%)',
  violet:
    'radial-gradient(120% 120% at 25% 15%, rgba(86,52,150,0.9), rgba(10,6,20,0.98) 70%)',
  amber:
    'radial-gradient(120% 120% at 25% 15%, rgba(150,100,30,0.9), rgba(18,12,5,0.98) 70%)',
  crimson:
    'radial-gradient(120% 120% at 25% 15%, rgba(140,40,60,0.9), rgba(18,6,10,0.98) 70%)',
};

function storyBackground(token: string | null): string {
  return BACKGROUNDS[token ?? 'emerald'] ?? BACKGROUNDS.emerald!;
}

export interface StoryViewerProps {
  groups: StoryGroupDTO[];
  initialAuthorId: string;
  onClose: () => void;
}

/**
 * Full-screen story player. It keeps its own position so a socket update to the
 * feed cannot move the story under the reader's finger; it closes when the last
 * story in the last group ends.
 */
export function StoryViewer({ groups, initialAuthorId, onClose }: StoryViewerProps) {
  const me = useAuthStore((state) => state.user);
  const markViewed = useStoriesStore((state) => state.markViewed);
  const loadViews = useStoriesStore((state) => state.loadViews);
  const reducedMotion = useEffectiveReducedMotion();

  const [authorIndex, setAuthorIndex] = useState(() =>
    Math.max(
      0,
      groups.findIndex((group) => group.author.id === initialAuthorId),
    ),
  );
  const [storyIndex, setStoryIndex] = useState(0);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [views, setViews] = useState<StoryViewsDTO | null>(null);

  const group = groups[authorIndex];
  const story: StoryDTO | undefined = group?.stories[storyIndex];
  const dialogRef = useDialogFocus(Boolean(story), onClose);
  const isOwn = Boolean(group && me && group.author.id === me.id);
  const isVideo = story?.kind === 'VIDEO';
  const durationMs = story?.durationMs ?? STORY_DEFAULT_DURATION_MS;

  const advance = useCallback(
    (delta: 1 | -1) => {
      setViewsOpen(false);
      const current = groups[authorIndex];
      if (!current) {
        onClose();
        return;
      }
      const nextIndex = storyIndex + delta;
      if (nextIndex >= 0 && nextIndex < current.stories.length) {
        setStoryIndex(nextIndex);
        return;
      }
      const nextAuthor = authorIndex + delta;
      if (nextAuthor < 0 || nextAuthor >= groups.length) {
        onClose();
        return;
      }
      setAuthorIndex(nextAuthor);
      setStoryIndex(delta === 1 ? 0 : Math.max(0, groups[nextAuthor]!.stories.length - 1));
    },
    [authorIndex, groups, onClose, storyIndex],
  );

  // The timer belongs to the story on screen; a tap restarts it on the next one.
  useEffect(() => {
    if (!story || story.kind === 'VIDEO') return;
    if (viewsOpen) return;
    const timer = setTimeout(() => advance(1), durationMs);
    return () => clearTimeout(timer);
  }, [story?.id, story?.kind, durationMs, advance, viewsOpen]);

  useEffect(() => {
    if (story && !isOwn) void markViewed(story.id);
  }, [story?.id, isOwn, markViewed]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') advance(1);
      if (event.key === 'ArrowLeft') advance(-1);
    };
    document.addEventListener('keydown', onKeyDown);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previous;
    };
  }, [advance]);

  if (!story || !group) return null;

  const openViews = async () => {
    if (viewsOpen) {
      setViewsOpen(false);
      return;
    }
    setViewsOpen(true);
    setViews(null);
    setViews(await loadViews(story.id));
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Story by ${group.author.displayName}`}
      tabIndex={-1}
      className="fixed inset-0 z-[90] flex flex-col bg-[#05030a] outline-none"
    >
      <div className="mx-auto flex h-full w-full max-w-xl flex-col">
        {/* Progress: one bar per story in this group, the active one filling. */}
        <div className="flex gap-1 px-3 pt-3" aria-hidden>
          {group.stories.map((item, index) => (
            <div
              key={item.id}
              className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/15"
            >
              {index < storyIndex ? (
                <div className="h-full w-full bg-bone/80" />
              ) : index === storyIndex ? (
                <motion.div
                  key={item.id}
                  className="h-full bg-bone/85"
                  initial={{ width: '0%' }}
                  animate={{ width: '100%' }}
                  transition={{
                    duration: reducedMotion || isVideo ? 0 : durationMs / 1000,
                    ease: 'linear',
                  }}
                />
              ) : null}
            </div>
          ))}
        </div>

        <header className="flex items-center gap-3 px-4 py-3">
          <Avatar
            name={group.author.displayName}
            src={group.author.avatarUrl ?? undefined}
            size="sm"
            gem={isOwn ? 'gold' : 'emerald'}
            storyRing="seen"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-bone">
              {group.author.displayName}
            </p>
            <p className="text-xs text-bone/60">
              {formatLastSeen(story.createdAt)} ·{' '}
              {story.visibility.toLowerCase().replace('_', ' ')}
            </p>
          </div>
          {isOwn ? (
            <button
              type="button"
              onClick={() => void openViews()}
              className="flex items-center gap-1.5 text-xs text-bone/60 transition-colors hover:text-bone"
            >
              {story.viewCount} {story.viewCount === 1 ? 'view' : 'views'}
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close stories"
            className="flex h-8 w-8 items-center justify-center text-bone/70 transition-colors hover:text-bone"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
              <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.6" />
            </svg>
          </button>
        </header>

        <div className="relative min-h-0 flex-1 overflow-hidden">
          {isVideo ? (
            <video
              key={story.id}
              src={story.mediaUrl ?? undefined}
              poster={story.thumbnailUrl ?? undefined}
              className="h-full w-full object-contain"
              autoPlay
              playsInline
              onEnded={() => advance(1)}
            />
          ) : story.kind === 'IMAGE' ? (
            <img
              key={story.id}
              src={story.mediaUrl ?? undefined}
              alt={story.caption ?? 'Story'}
              className="h-full w-full object-contain"
            />
          ) : (
            <div
              className="flex h-full w-full items-center justify-center px-8"
              style={{ background: storyBackground(story.background) }}
            >
              <p className="max-w-md text-balance text-center font-display text-2xl leading-snug text-bone">
                {story.caption}
              </p>
            </div>
          )}

          {story.caption && story.kind !== 'TEXT' ? (
            <p className="absolute inset-x-0 bottom-0 bg-[linear-gradient(transparent,rgba(5,3,10,0.9))] px-5 pb-5 pt-12 text-center text-sm text-bone/90">
              {story.caption}
            </p>
          ) : null}

          {/* Tap left for the previous story, right for the next one. */}
          <button
            type="button"
            aria-label="Previous story"
            onClick={() => advance(-1)}
            className="absolute inset-y-0 left-0 w-1/3 cursor-default focus-visible:bg-white/5"
          />
          <button
            type="button"
            aria-label="Next story"
            onClick={() => advance(1)}
            className="absolute inset-y-0 right-0 w-2/3 cursor-default focus-visible:bg-white/5"
          />

          {viewsOpen ? (
            <div className="absolute inset-x-0 bottom-0 max-h-[60%] overflow-y-auto rounded-t-lg border-t border-[color:var(--hairline)] bg-[color:rgba(9,5,16,0.96)] px-4 py-4 backdrop-blur">
              <p className="text-inscribed mb-3">Seen by</p>
              {views === null ? (
                <p className="py-4 text-center text-xs text-bone/60">Reading the list…</p>
              ) : views.views.length === 0 ? (
                <p className="py-4 text-center text-xs text-bone/60">No one yet</p>
              ) : (
                <ul className="space-y-3">
                  {views.views.map((entry) => (
                    <li key={entry.user.id} className="flex items-center gap-3">
                      <Avatar
                        name={entry.user.displayName}
                        src={entry.user.avatarUrl ?? undefined}
                        size="xs"
                        gem="emerald"
                      />
                      <span className="min-w-0 flex-1 truncate text-sm text-bone/85">
                        {entry.user.displayName}
                      </span>
                      <span className="text-xs text-bone/60">
                        {formatLastSeen(entry.viewedAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </div>

        <div className={cn('flex items-center justify-center gap-2 px-4 py-3')}>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => advance(-1)}
            disabled={authorIndex === 0 && storyIndex === 0}
          >
            Back
          </Button>
          <Button size="sm" variant="ghost" onClick={() => advance(1)}>
            Next
          </Button>
        </div>
      </div>
    </div>
  );
}
