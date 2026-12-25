import { useEffect, useRef, useState } from 'react';
import type { ConversationMediaItemDTO } from '@voidlink/shared';
import { api } from '../../lib/api';
import { useAttachmentUrls } from '../../hooks/useAttachmentUrls';
import { useChatStore } from '../../store/chat';
import { GemIcon } from '../ui/GemIcon';
import { Panel } from '../ui/Panel';
import { Blurhash } from './media/Blurhash';
import { Lightbox, type LightboxItem } from './media/Lightbox';
import { VoiceNote } from './media/VoiceNote';

function PhotoTile({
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

function VideoTile({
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

export function SharedMediaPanel({ conversationId }: { conversationId: string }) {
  const [items, setItems] = useState<ConversationMediaItemDTO[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [viewer, setViewer] = useState<LightboxItem | null>(null);
  const requestRef = useRef(0);

  // A live thread can add or delete media; the thread's message list is what
  // changes, so the panel refreshes when that summary key moves.
  const revision = useChatStoreRevision(conversationId);

  useEffect(() => {
    setItems([]);
    setLoaded(false);
    setViewer(null);
  }, [conversationId]);

  useEffect(() => {
    const request = ++requestRef.current;
    setError(false);
    api
      .get<{ media: ConversationMediaItemDTO[] }>(`/v1/conversations/${conversationId}/media`)
      .then((data) => {
        if (request !== requestRef.current) return;
        setItems(Array.isArray(data?.media) ? data.media : []);
        setLoaded(true);
      })
      .catch(() => {
        if (request !== requestRef.current) return;
        setError(true);
      });
  }, [conversationId, revision, reloadToken]);

  const visual = items.filter((item) => item.kind === 'IMAGE' || item.kind === 'VIDEO');
  const voices = items.filter((item) => item.kind === 'VOICE');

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
            Photos, videos and voice notes from this chat appear here. Send one with the
            + button in the message box.
          </p>
        </div>
      ) : null}

      {visual.length > 0 ? (
        <div role="list" aria-label="Shared photos and videos" className="grid grid-cols-3 gap-1.5">
          {visual.map((item) => (
            <div role="listitem" key={item.id}>
              {item.kind === 'IMAGE' ? (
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

      <Lightbox item={viewer} onClose={() => setViewer(null)} />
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
