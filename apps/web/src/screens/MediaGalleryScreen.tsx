import { useEffect, useRef, useState } from 'react';
import type {
  ConversationMediaItemDTO,
  GalleryMediaItemDTO,
  GalleryMediaPage,
} from '@voidlink/shared';
import { api } from '../lib/api';
import { useScrollMemory } from '../hooks/useScrollMemory';
import { Button } from '../components/ui/Button';
import { GemIcon } from '../components/ui/GemIcon';
import { Input } from '../components/ui/Input';
import { Lightbox, type LightboxItem } from '../components/chat/media/Lightbox';
import { FileRow } from '../components/chat/media/MediaMessage';
import { VoiceNote } from '../components/chat/media/VoiceNote';
import {
  PhotoTile,
  VideoTile,
  ViewOnceTile,
} from '../components/chat/SharedMediaPanel';

type GalleryFilter = 'all' | 'image' | 'video' | 'voice' | 'file';

const FILTERS: Array<{ value: GalleryFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'image', label: 'Photos' },
  { value: 'video', label: 'Videos' },
  { value: 'voice', label: 'Voice notes' },
  { value: 'file', label: 'Files' },
];

/** Gallery URL with the active filter, search text and optional older cursor. */
function galleryPath(filter: GalleryFilter, search: string, cursor?: string | null): string {
  const params = new URLSearchParams();
  if (filter !== 'all') params.set('kind', filter);
  if (search) params.set('q', search);
  if (cursor) params.set('cursor', cursor);
  const query = params.toString();
  return query ? `/v1/media/gallery?${query}` : '/v1/media/gallery';
}

function ChatLink({
  name,
  conversationId,
  onOpenConversation,
}: {
  name: string;
  conversationId: string;
  onOpenConversation: (conversationId: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpenConversation(conversationId)}
      aria-label={`Open chat ${name}`}
      title={name}
      className="flex min-h-11 w-full items-center truncate text-left text-xs text-bone/60 transition-colors hover:text-[color:var(--titan-gold-300)]"
    >
      <span className="truncate">{name}</span>
    </button>
  );
}

export function MediaGalleryScreen({
  onOpenConversation,
}: {
  onOpenConversation: (conversationId: string) => void;
}) {
  const [items, setItems] = useState<GalleryMediaItemDTO[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [viewer, setViewer] = useState<LightboxItem | null>(null);
  const [filter, setFilter] = useState<GalleryFilter>('all');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const requestRef = useRef(0);
  const scrollRef = useScrollMemory<HTMLDivElement>('media');

  // Wait for a pause in typing before the search reaches the server.
  useEffect(() => {
    const text = search.trim();
    const timer = window.setTimeout(() => setQuery(text), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const request = ++requestRef.current;
    setItems([]);
    setLoaded(false);
    setError(false);
    setMoreError(false);
    setLoadingMore(false);
    setActionError(null);
    setHasMore(false);
    setNextCursor(null);
    api
      .get<GalleryMediaPage>(galleryPath(filter, query))
      .then((page) => {
        if (request !== requestRef.current) return;
        setItems(Array.isArray(page?.media) ? page.media : []);
        setHasMore(Boolean(page?.hasMore));
        setNextCursor(typeof page?.nextCursor === 'string' ? page.nextCursor : null);
        setLoaded(true);
      })
      .catch(() => {
        if (request !== requestRef.current) return;
        setError(true);
        setHasMore(false);
        setNextCursor(null);
      });
  }, [reloadToken, filter, query]);

  const loadOlder = async () => {
    if (!nextCursor || loadingMore) return;
    const request = requestRef.current;
    setLoadingMore(true);
    setMoreError(false);
    try {
      const page = await api.get<GalleryMediaPage>(galleryPath(filter, query, nextCursor));
      if (request !== requestRef.current) return;
      setItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        const older = Array.isArray(page?.media) ? page.media : [];
        return [...current, ...older.filter((item) => !seen.has(item.id))];
      });
      setHasMore(Boolean(page?.hasMore));
      setNextCursor(typeof page?.nextCursor === 'string' ? page.nextCursor : null);
    } catch {
      if (request !== requestRef.current) return;
      setMoreError(true);
    } finally {
      if (request === requestRef.current) setLoadingMore(false);
    }
  };

  const openViewOnce = async (item: ConversationMediaItemDTO) => {
    setActionError(null);
    try {
      const data = await api.post<{ url: string; expiresAt: string }>(
        `/v1/attachments/${item.id}/view`,
      );
      if (data?.url) {
        setViewer({
          url: data.url,
          kind: item.kind === 'VIDEO' ? 'VIDEO' : 'IMAGE',
          viewOnce: true,
          attachmentId: item.id,
        });
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not open this view-once item.');
    }
  };

  const burnViewer = () => {
    if (!viewer?.attachmentId || !viewer.viewOnce) return;
    const openedAt = new Date().toISOString();
    setItems((current) =>
      current.map((item) =>
        item.id === viewer.attachmentId
          ? { ...item, openedAt, url: null, thumbnailUrl: null }
          : item,
      ),
    );
  };

  const clearFilters = () => {
    setFilter('all');
    setSearch('');
    setQuery('');
  };

  const narrowed = filter !== 'all' || query.length > 0;
  const visual = items.filter((item) => item.kind === 'IMAGE' || item.kind === 'VIDEO');
  const voices = items.filter((item) => item.kind === 'VOICE');
  const files = items.filter((item) => item.kind === 'FILE');

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="border-b border-[color:var(--hairline)] px-5 py-4 md:px-10">
        <div className="mx-auto w-full max-w-3xl">
          <h1 className="font-display text-title font-semibold tracking-[-0.01em] text-bone">
            Media
          </h1>
          <p className="mt-1 text-sm leading-relaxed text-bone/70">Shared across your chats.</p>
          <div className="mt-3 space-y-2.5">
            <Input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by chat name or file type"
              aria-label="Search media"
              autoComplete="off"
            />
            <div role="group" aria-label="Media type" className="flex flex-wrap gap-1.5">
              {FILTERS.map((option) => {
                const active = filter === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilter(option.value)}
                    className={
                      active
                        ? 'inline-flex min-h-11 items-center rounded-full border border-[color:rgba(201,162,39,0.65)] bg-[color:rgba(201,162,39,0.12)] px-3 text-xs font-medium text-[color:var(--titan-gold-300)]'
                        : 'inline-flex min-h-11 items-center rounded-full border border-[color:var(--hairline)] px-3 text-xs font-medium text-bone/65 transition-colors hover:text-[color:var(--titan-gold-300)]'
                    }
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </header>

      <div
        ref={scrollRef}
        data-testid="media-gallery-scroller"
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto w-full max-w-3xl px-5 pb-10 pt-5 md:px-10">
          {!loaded && !error ? (
            <p className="text-xs text-bone/60">Loading media…</p>
          ) : null}

          {error && items.length === 0 ? (
            <div className="flex flex-col items-center gap-3 border border-dashed border-[color:var(--hairline)] px-4 py-10 text-center">
              <p role="alert" className="text-sm text-[color:var(--ember)]">
                Media could not load. Check your connection and try again.
              </p>
              <Button size="sm" variant="metal" onClick={() => setReloadToken((value) => value + 1)}>
                Try again
              </Button>
            </div>
          ) : null}

          {loaded && items.length === 0 ? (
            <div className="flex flex-col items-center justify-center border border-dashed border-[color:var(--hairline)] px-4 py-12 text-center">
              <GemIcon gem="amber" size={30} className="opacity-60" />
              {narrowed ? (
                <>
                  <p className="mt-3 max-w-sm text-sm leading-relaxed text-bone/60">
                    No media matches your search or filter.
                  </p>
                  <div className="mt-3">
                    <Button size="sm" variant="metal" onClick={clearFilters}>
                      Clear filters and search
                    </Button>
                  </div>
                </>
              ) : (
                <p className="mt-3 max-w-sm text-sm leading-relaxed text-bone/60">
                  Photos, videos, voice notes, files and view-once media from your chats appear
                  here. Open a chat to send one.
                </p>
              )}
            </div>
          ) : null}

          {visual.length > 0 ? (
            <div role="list" aria-label="Shared photos and videos" className="grid grid-cols-3 gap-2">
              {visual.map((item) => (
                <div role="listitem" key={item.id} className="min-w-0">
                  {item.viewOnce ? (
                    <ViewOnceTile item={item} onOpen={(target) => void openViewOnce(target)} />
                  ) : item.kind === 'IMAGE' ? (
                    <PhotoTile item={item} onOpen={setViewer} />
                  ) : (
                    <VideoTile item={item} onOpen={setViewer} />
                  )}
                  <ChatLink
                    name={item.conversationName}
                    conversationId={item.conversationId}
                    onOpenConversation={onOpenConversation}
                  />
                </div>
              ))}
            </div>
          ) : null}

          {voices.length > 0 ? (
            <ul
              aria-label="Shared voice notes"
              className={visual.length > 0 ? 'mt-3 space-y-1.5' : 'space-y-1.5'}
            >
              {voices.map((item) => (
                <li key={item.id} className="border border-[color:var(--hairline)] px-2">
                  <VoiceNote attachment={item} />
                  <ChatLink
                    name={item.conversationName}
                    conversationId={item.conversationId}
                    onOpenConversation={onOpenConversation}
                  />
                </li>
              ))}
            </ul>
          ) : null}

          {files.length > 0 ? (
            <ul
              aria-label="Shared files"
              className={
                visual.length > 0 || voices.length > 0 ? 'mt-3 space-y-1.5' : 'space-y-1.5'
              }
            >
              {files.map((item) => (
                <li key={item.id} className="border border-[color:var(--hairline)] px-2">
                  <FileRow attachment={item} fill />
                  <ChatLink
                    name={item.conversationName}
                    conversationId={item.conversationId}
                    onOpenConversation={onOpenConversation}
                  />
                </li>
              ))}
            </ul>
          ) : null}

          {actionError ? (
            <p role="alert" className="mt-3 text-xs text-[color:var(--ember)]">
              {actionError}
            </p>
          ) : null}

          {hasMore ? (
            <div className="mt-4 flex flex-col items-center gap-1.5">
              {moreError ? (
                <p role="alert" className="text-xs text-[color:var(--ember)]">
                  Older media could not load. Check your connection and try again.
                </p>
              ) : null}
              <button
                type="button"
                onClick={() => void loadOlder()}
                disabled={loadingMore}
                className="inline-flex min-h-11 items-center rounded-lg border border-[color:var(--hairline)] px-3 text-xs font-medium text-bone/65 transition-colors hover:text-[color:var(--titan-gold-300)] disabled:opacity-40"
              >
                {loadingMore ? 'Loading older media…' : moreError ? 'Retry older media' : 'Load older media'}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <Lightbox item={viewer} onClose={() => setViewer(null)} onBurn={burnViewer} />
    </div>
  );
}
