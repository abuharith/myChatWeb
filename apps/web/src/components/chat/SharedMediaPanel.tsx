import { useEffect, useRef, useState } from 'react';
import type { ConversationMediaItemDTO, ConversationMediaPage } from '@voidlink/shared';
import { api } from '../../lib/api';
import { useAttachmentUrls } from '../../hooks/useAttachmentUrls';
import { useChatStore } from '../../store/chat';
import { GemIcon } from '../ui/GemIcon';
import { Panel } from '../ui/Panel';
import { Blurhash } from './media/Blurhash';
import { Lightbox, type LightboxItem } from './media/Lightbox';
import { FileRow } from './media/MediaMessage';
import { VoiceNote } from './media/VoiceNote';

export function PhotoTile({
  item,
  onOpen,
}: {
  item: ConversationMediaItemDTO;
  onOpen: (item: LightboxItem) => void;
}) {
  const { url, thumbnailUrl, refresh } = useAttachmentUrls(item);
  const [loaded, setLoaded] = useState(false);
  const src = thumbnailUrl ?? url;
  if (!src) return null;

  const open = async () => {
    // A tile that never loaded may hold an expired signature; re-sign first.
    const fresh = loaded ? null : await refresh(true);
    const target = fresh?.url ?? url;
    if (target) onOpen({ url: target, kind: 'IMAGE', viewOnce: false, attachmentId: item.id });
  };

  return (
    <button
      type="button"
      onClick={() => void open()}
      aria-label="Open photo"
      className="relative block aspect-square w-full overflow-hidden border border-[color:var(--hairline)] bg-black/40"
    >
      <img
        src={src}
        alt=""
        loading="lazy"
        onLoad={() => setLoaded(true)}
        onError={() => {
          setLoaded(false);
          void refresh();
        }}
        className="h-full w-full object-cover"
      />
    </button>
  );
}

export function VideoTile({
  item,
  onOpen,
}: {
  item: ConversationMediaItemDTO;
  onOpen: (item: LightboxItem) => void;
}) {
  const { url, thumbnailUrl, refresh } = useAttachmentUrls(item);
  const [thumbFailed, setThumbFailed] = useState(false);

  const open = async () => {
    const fresh = await refresh(true);
    const target = fresh?.url ?? url;
    if (target) onOpen({ url: target, kind: 'VIDEO', viewOnce: false, attachmentId: item.id });
  };

  return (
    <button
      type="button"
      onClick={() => void open()}
      aria-label="Play video"
      className="relative flex aspect-square w-full items-center justify-center overflow-hidden border border-[color:var(--hairline)] bg-black/50"
    >
      {thumbnailUrl && !thumbFailed ? (
        <img
          src={thumbnailUrl}
          alt=""
          loading="lazy"
          onError={() => {
            setThumbFailed(true);
            void refresh();
          }}
          className="absolute inset-0 h-full w-full object-cover opacity-80"
        />
      ) : item.blurhash ? (
        <Blurhash hash={item.blurhash} />
      ) : null}
      <span
        aria-hidden
        className="relative z-10 flex h-8 w-8 items-center justify-center rounded-full border border-[color:rgba(201,162,39,0.5)] bg-black/55 text-[color:var(--titan-gold-300)]"
      >
        <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden>
          <path d="M7 4.5 19 12 7 19.5Z" fill="currentColor" />
        </svg>
      </span>
    </button>
  );
}

export function ViewOnceTile({
  item,
  onOpen,
}: {
  item: ConversationMediaItemDTO;
  onOpen: (item: ConversationMediaItemDTO) => void;
}) {
  const opened = Boolean(item.openedAt);
  return (
    <button
      type="button"
      disabled={opened}
      onClick={() => onOpen(item)}
      aria-label={opened ? 'View-once media already opened' : 'Open view-once media'}
      className={
        opened
          ? 'relative flex aspect-square w-full flex-col items-center justify-center overflow-hidden border border-[color:var(--hairline)] bg-black/40 text-bone/60'
          : 'relative flex aspect-square w-full flex-col items-center justify-center overflow-hidden border border-[color:rgba(201,162,39,0.45)] bg-black/40 text-[color:var(--titan-gold-300)]'
      }
    >
      {!opened && item.blurhash ? <Blurhash hash={item.blurhash} /> : null}
      {!opened && !item.blurhash ? (
        <span
          aria-hidden
          className="absolute inset-0 bg-[radial-gradient(circle_at_35%_30%,rgba(155,92,255,0.35),rgba(8,5,14,0.9))]"
        />
      ) : null}
      <span className="relative z-10 flex flex-col items-center gap-0.5 px-1 text-center">
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
          {opened ? (
            <path
              d="M4 4l16 16M10.6 6.2A9.9 9.9 0 0 1 12 6c5 0 9 4.2 9 6 0 .8-.9 2.2-2.5 3.5M6.4 8.1C4.6 9.5 3 11.3 3 12c0 1.8 4 6 9 6 1.6 0 3-.4 4.2-1.1"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          ) : (
            <>
              <path
                d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <circle cx="12" cy="12" r="2.7" fill="none" stroke="currentColor" strokeWidth="1.4" />
            </>
          )}
        </svg>
        <span className="text-xs font-medium">{opened ? 'opened once' : 'view once'}</span>
        {!opened ? <span className="text-xs text-bone/60">burns on close</span> : null}
      </span>
    </button>
  );
}

export function SharedMediaPanel({ conversationId }: { conversationId: string }) {
  const [items, setItems] = useState<ConversationMediaItemDTO[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [viewer, setViewer] = useState<LightboxItem | null>(null);
  const requestRef = useRef(0);

  // A live thread can add or delete media; the thread's message list is what
  // changes, so the panel refreshes when that summary key moves.
  const revision = useChatStoreRevision(conversationId);

  useEffect(() => {
    setItems([]);
    setLoaded(false);
    setViewer(null);
    setHasMore(false);
    setNextCursor(null);
    setLoadingMore(false);
    setMoreError(false);
    setActionError(null);
  }, [conversationId]);

  useEffect(() => {
    const request = ++requestRef.current;
    setError(false);
    setMoreError(false);
    setLoadingMore(false);
    setActionError(null);
    api
      .get<ConversationMediaPage>(`/v1/conversations/${conversationId}/media`)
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
  }, [conversationId, revision, reloadToken]);

  const loadOlder = async () => {
    if (!nextCursor || loadingMore) return;
    const request = requestRef.current;
    setLoadingMore(true);
    setMoreError(false);
    try {
      const page = await api.get<ConversationMediaPage>(
        `/v1/conversations/${conversationId}/media?cursor=${encodeURIComponent(nextCursor)}`,
      );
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

  const visual = items.filter((item) => item.kind === 'IMAGE' || item.kind === 'VIDEO');
  const voices = items.filter((item) => item.kind === 'VOICE');
  const files = items.filter((item) => item.kind === 'FILE');

  return (
    <Panel title="Shared media">
      {!loaded && !error ? (
        <p className="text-xs text-bone/60">Loading media…</p>
      ) : null}

      {error && items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 border border-dashed border-[color:var(--hairline)] px-3 py-5 text-center">
          <p className="text-xs text-bone/60">Shared media could not load. Check your connection and try again.</p>
          <button
            type="button"
            onClick={() => setReloadToken((value) => value + 1)}
            className="inline-flex min-h-11 items-center rounded-lg border border-[color:var(--hairline)] px-3 text-xs font-medium text-bone/65 hover:text-bone"
          >
            Retry
          </button>
        </div>
      ) : null}

      {loaded && items.length === 0 ? (
        <div className="flex flex-col items-center justify-center border border-dashed border-[color:var(--hairline)] px-3 py-6 text-center">
          <GemIcon gem="amber" size={22} className="opacity-60" />
          <p className="mt-2 text-xs leading-relaxed text-bone/60">
            Photos, videos, voice notes, files and view-once media from this chat appear
            here. Send one with the + button in the message box.
          </p>
        </div>
      ) : null}

      {visual.length > 0 ? (
        <div role="list" aria-label="Shared photos and videos" className="grid grid-cols-3 gap-1.5">
          {visual.map((item) => (
            <div role="listitem" key={item.id}>
              {item.viewOnce ? (
                <ViewOnceTile item={item} onOpen={(target) => void openViewOnce(target)} />
              ) : item.kind === 'IMAGE' ? (
                <PhotoTile item={item} onOpen={setViewer} />
              ) : (
                <VideoTile item={item} onOpen={setViewer} />
              )}
            </div>
          ))}
        </div>
      ) : null}

      {voices.length > 0 ? (
        <ul
          aria-label="Shared voice notes"
          className={visual.length > 0 ? 'mt-2 space-y-1.5' : 'space-y-1.5'}
        >
          {voices.map((item) => (
            <li key={item.id} className="border border-[color:var(--hairline)] px-2">
              <VoiceNote attachment={item} />
            </li>
          ))}
        </ul>
      ) : null}

      {files.length > 0 ? (
        <ul
          aria-label="Shared files"
          className={
            visual.length > 0 || voices.length > 0 ? 'mt-2 space-y-1.5' : 'space-y-1.5'
          }
        >
          {files.map((item) => (
            <li key={item.id}>
              <FileRow attachment={item} fill />
            </li>
          ))}
        </ul>
      ) : null}

      {actionError ? (
        <p role="alert" className="mt-2 text-xs text-[color:var(--ember)]">
          {actionError}
        </p>
      ) : null}

      {hasMore ? (
        <div className="mt-3 flex flex-col items-center gap-1.5">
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

      <Lightbox item={viewer} onClose={() => setViewer(null)} onBurn={burnViewer} />
    </Panel>
  );
}

/** Changes when the thread's loaded messages gain, lose or replace media. */
function useChatStoreRevision(conversationId: string): string {
  return useChatStore((state) => {
    const list = state.messages[conversationId];
    if (!list || list.length === 0) return '';
    let attachments = 0;
    for (const message of list) attachments += message.attachments.length;
    const last = list[list.length - 1];
    return `${list.length}:${attachments}:${last?.id ?? ''}`;
  });
}
