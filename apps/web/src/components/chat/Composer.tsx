import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { AttachmentDTO, ConversationDTO, UserSummaryDTO } from '@voidlink/shared';
import { formatBytes } from '../../lib/format';
import { readDraft, writeDraft } from '../../lib/drafts';
import { replyBodyPreview } from '../../lib/reply';
import { cn } from '../../lib/cn';
import { CHAT_COLUMN_CLASS } from '../../lib/layout';
import { uploadMedia } from '../../lib/media';
import { matchMentionPeople, mentionQueryAt, type MentionQuery } from '../../lib/mentions';
import { useVoiceRecorder, type VoiceClip } from '../../hooks/useVoiceRecorder';
import { useChatStore } from '../../store/chat';
import { useAuthStore } from '../../store/auth';
import { notify } from '../../store/toast';
import { getChatSocket } from '../../lib/socket';
import { Avatar } from '../ui/Avatar';
import { GemIcon } from '../ui/GemIcon';
import { Lightbox, type LightboxItem } from './media/Lightbox';

const TYPING_INTERVAL = 2200;
const ACCEPT = 'image/*,video/*,audio/*,application/pdf,text/plain,application/zip';
const VOICE_HINT_KEY = 'voidlink.voice-hint-seen';
/** How far left a held microphone must slide before the recording is dropped. */
const SLIDE_CANCEL_PX = 80;

function clock(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function readVoiceHint(): boolean {
  try {
    return localStorage.getItem(VOICE_HINT_KEY) !== '1';
  } catch {
    return true;
  }
}

function rememberVoiceHint(): void {
  try {
    localStorage.setItem(VOICE_HINT_KEY, '1');
  } catch {
    // Private mode or storage disabled: the hint simply shows again next time.
  }
}

export function Composer({ conversation }: { conversation: ConversationDTO }) {
  const [value, setValue] = useState('');
  const [staged, setStaged] = useState<AttachmentDTO[]>([]);
  const [uploading, setUploading] = useState<{ name: string; percent: number } | null>(
    null,
  );
  const [viewOnce, setViewOnce] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [sendingVoice, setSendingVoice] = useState(false);
  /** The recorded clip waiting for review before it is uploaded. */
  const [voicePreview, setVoicePreview] = useState<{ clip: VoiceClip; url: string | null } | null>(
    null,
  );
  const [voiceHint, setVoiceHint] = useState(readVoiceHint);
  const [stagedPreview, setStagedPreview] = useState<LightboxItem | null>(null);
  const [slideOffset, setSlideOffset] = useState(0);
  /** The small attach menu above the + button: photo/video, or a document. */
  const [attachOpen, setAttachOpen] = useState(false);

  const send = useChatStore((state) => state.send);
  const online = useChatStore((state) => state.online);
  const reconnecting = useChatStore((state) => state.reconnecting);
  const me = useAuthStore((state) => state.user);
  const replyTarget = useChatStore((state) => state.replyTarget);
  const clearReplyTarget = useChatStore((state) => state.clearReplyTarget);
  const editTarget = useChatStore((state) => state.editTarget);
  const clearEditTarget = useChatStore((state) => state.clearEditTarget);
  const editMessage = useChatStore((state) => state.editMessage);
  const threadMessages = useChatStore((state) => state.messages[conversation.id]);
  const replyTargetId =
    replyTarget?.conversationId === conversation.id ? replyTarget.messageId : null;
  const replyTargetMessage = replyTargetId
    ? threadMessages?.find((message) => message.id === replyTargetId)
    : undefined;
  const editTargetId =
    editTarget?.conversationId === conversation.id ? editTarget.messageId : null;
  const editTargetMessage = editTargetId
    ? threadMessages?.find((message) => message.id === editTargetId)
    : undefined;
  const [mention, setMention] = useState<MentionQuery | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastTypingRef = useRef(0);
  const recorder = useVoiceRecorder();

  const uploadAbortRef = useRef<AbortController | null>(null);
  /** Files that failed to upload in this composer, kept for retry or removal. */
  const [failedUploads, setFailedUploads] = useState<
    Array<{ id: string; file: File; name: string; error: string }>
  >([]);
  const voiceUrlRef = useRef<string | null>(null);
  /** Recording state mirrored in a ref: pointer handlers run before React re-renders. */
  const recordingRef = useRef(false);
  const holdRef = useRef<{ pointerId: number; startX: number; cancelled: boolean } | null>(null);
  const pendingReleaseRef = useRef<'stop' | 'cancel' | null>(null);
  const suppressClickRef = useRef(false);
  /** Window listeners for the current hold; removed on release, cancel or unmount. */
  const holdCleanupRef = useRef<(() => void) | null>(null);

  // Only people in this conversation can be mentioned; the server enforces the
  // same limit when it reads the sent text.
  const mentionPeople = mention
    ? matchMentionPeople(
        conversation.participants.filter((person) => person.id !== me?.id),
        mention.query,
      )
    : [];

  /** Re-reads the word at the caret, so the picker follows typing and clicks. */
  const syncMention = (next: string, caret: number) => {
    setMention(mentionQueryAt(next, caret));
    setMentionIndex(0);
  };

  /** Replaces the half-typed `@name` with the chosen username and a space. */
  const chooseMention = (person: UserSummaryDTO) => {
    if (!mention) return;
    const insert = `@${person.username} `;
    const next = `${value.slice(0, mention.start)}${insert}${value.slice(mention.end)}`;
    const caret = mention.start + insert.length;
    setValue(next);
    // A mention inserted into the text is part of the draft too.
    if (me?.id && !editTargetId) writeDraft(me.id, conversation.id, next);
    setMention(null);
    setMentionIndex(0);
    const element = textareaRef.current;
    if (element) {
      // Write the text now and place the caret in the same step: React re-renders
      // with this same string, so it leaves the caret where it was put. A later
      // frame would race a fast typist and eat the first character.
      element.value = next;
      element.focus();
      element.setSelectionRange(caret, caret);
    }
  };

  const detachHoldListeners = () => {
    holdCleanupRef.current?.();
    holdCleanupRef.current = null;
  };

  const clearVoicePreview = () => {
    if (voiceUrlRef.current) {
      try {
        URL.revokeObjectURL?.(voiceUrlRef.current);
      } catch {
        // Nothing to release.
      }
      voiceUrlRef.current = null;
    }
    setVoicePreview(null);
  };

  useEffect(() => {
    // Each chat keeps its own unsent text on this device (WP-F F7).
    setValue(me?.id ? readDraft(me.id, conversation.id) : '');
    setStaged([]);
    setViewOnce(false);
    setError(null);
    setMention(null);
    setMentionIndex(0);
    setSlideOffset(0);
    setStagedPreview(null);
    setAttachOpen(false);
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    if (voiceUrlRef.current) {
      try {
        URL.revokeObjectURL?.(voiceUrlRef.current);
      } catch {
        // Nothing to release.
      }
      voiceUrlRef.current = null;
    }
    setVoicePreview(null);
    setUploading(null);
    setFailedUploads([]);
    setSendingVoice(false);
    detachHoldListeners();
    holdRef.current = null;
    pendingReleaseRef.current = null;
    recordingRef.current = false;
    lastTypingRef.current = 0;
  }, [conversation.id, me?.id]);

  useEffect(
    () => () => {
      uploadAbortRef.current?.abort();
      detachHoldListeners();
      if (voiceUrlRef.current) {
        try {
          URL.revokeObjectURL?.(voiceUrlRef.current);
        } catch {
          // Nothing to release.
        }
      }
    },
    [],
  );

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
  }, [value]);

  // Choosing Reply on a message moves the caret to the composer at once.
  useEffect(() => {
    if (replyTargetId) textareaRef.current?.focus();
  }, [replyTargetId]);

  // Escape closes the attach menu wherever focus is on the composer.
  useEffect(() => {
    if (!attachOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAttachOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [attachOpen]);

  // Choosing Edit loads the message text into the composer and focuses it.
  useEffect(() => {
    if (!editTargetId) return;
    const target = useChatStore
      .getState()
      .messages[conversation.id]?.find((message) => message.id === editTargetId);
    if (!target) return;
    setValue(target.body ?? '');
    setStaged([]);
    setViewOnce(false);
    setError(null);
    setMention(null);
    setMentionIndex(0);
    textareaRef.current?.focus();
  }, [editTargetId, conversation.id]);

  const cancelEdit = () => {
    clearEditTarget();
    // The message editor is not the draft; put the saved draft back.
    setValue(me?.id ? readDraft(me.id, conversation.id) : '');
    setError(null);
    setMention(null);
    setMentionIndex(0);
  };

  const cancelUpload = () => {
    uploadAbortRef.current?.abort();
    setUploading(null);
  };

  /** Opens the system picker with one kind of file; the menu closes first. */
  const pickFiles = (accept: string) => {
    setAttachOpen(false);
    const element = fileRef.current;
    if (!element) return;
    element.accept = accept;
    element.click();
  };

  const dismissVoiceHint = () => {
    setVoiceHint(false);
    rememberVoiceHint();
  };

  const addFiles = async (files: FileList | File[]) => {
    const room = 10 - staged.length;
    const list = Array.from(files).slice(0, Math.max(0, room));
    if (list.length === 0) return;
    setError(null);
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    try {
      for (const file of list) {
        if (controller.signal.aborted) break;
        setUploading({ name: file.name, percent: 0 });
        try {
          const attachment = await uploadMedia(file, {
            onProgress: (percent) => setUploading({ name: file.name, percent }),
            signal: controller.signal,
          });
          if (controller.signal.aborted) break;
          setStaged((current) => [...current, attachment]);
        } catch (uploadError) {
          if (controller.signal.aborted) {
            notify('Upload cancelled.');
            break;
          }
          const message = uploadError instanceof Error ? uploadError.message : 'Upload failed';
          setError(message);
          setFailedUploads((current) => [
            ...current,
            { id: crypto.randomUUID(), file, name: file.name, error: message },
          ]);
        }
      }
    } finally {
      if (uploadAbortRef.current === controller) {
        uploadAbortRef.current = null;
        setUploading(null);
      }
    }
  };

  const retryFailedUpload = async (id: string) => {
    const entry = failedUploads.find((item) => item.id === id);
    if (!entry || uploading) return;
    setError(null);
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setUploading({ name: entry.name, percent: 0 });
    try {
      const attachment = await uploadMedia(entry.file, {
        onProgress: (percent) => setUploading({ name: entry.name, percent }),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setStaged((current) => [...current, attachment]);
      setFailedUploads((current) => current.filter((item) => item.id !== id));
    } catch (uploadError) {
      if (controller.signal.aborted) {
        notify('Upload cancelled.');
        return;
      }
      const message = uploadError instanceof Error ? uploadError.message : 'Upload failed';
      setError(message);
      setFailedUploads((current) =>
        current.map((item) => (item.id === id ? { ...item, error: message } : item)),
      );
    } finally {
      if (uploadAbortRef.current === controller) {
        uploadAbortRef.current = null;
        setUploading(null);
      }
    }
  };

  const removeFailedUpload = (id: string) => {
    setFailedUploads((current) => current.filter((item) => item.id !== id));
  };

  const removeStaged = (id: string) => {
    setStaged((current) => current.filter((attachment) => attachment.id !== id));
    if (staged.length <= 1) setViewOnce(false);
  };

  const signalTyping = (next: string) => {
    setValue(next);
    if (me?.id && !editTargetId) writeDraft(me.id, conversation.id, next);
    if (!next.trim()) return;
    const now = Date.now();
    if (now - lastTypingRef.current < TYPING_INTERVAL) return;
    lastTypingRef.current = now;
    getChatSocket()?.emit('typing:start', { conversationId: conversation.id });
  };

  const submit = async () => {
    const body = value.trim();
    if (editTargetId) {
      if (!body) return;
      const saved = await editMessage(editTargetId, body);
      if (saved) {
        clearEditTarget();
        setValue('');
        setError(null);
        setMention(null);
      }
      textareaRef.current?.focus();
      return;
    }
    if ((!body && staged.length === 0) || recorder.recording || sendingVoice) return;
    const attachments = staged;
    const once = viewOnce && attachments.length === 1;
    const replyToId = replyTargetId ?? undefined;
    setValue('');
    // Sent: the draft for this chat is no longer needed.
    if (me?.id) writeDraft(me.id, conversation.id, '');
    setStaged([]);
    setViewOnce(false);
    setError(null);
    setMention(null);
    clearReplyTarget();
    getChatSocket()?.emit('typing:stop', { conversationId: conversation.id });
    await send(body, attachments, {
      viewOnce: once,
      ...(replyToId ? { replyToId } : {}),
    });
    textareaRef.current?.focus();
  };

  /** Stops the recorder and keeps the clip in a preview instead of sending it. */
  const toPreview = async () => {
    const clip = await recorder.stop();
    recordingRef.current = false;
    if (!clip) return;
    setVoiceHint(false);
    rememberVoiceHint();
    let url: string | null = null;
    try {
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        url = URL.createObjectURL(clip.blob);
      }
    } catch {
      url = null;
    }
    if (voiceUrlRef.current) {
      try {
        URL.revokeObjectURL?.(voiceUrlRef.current);
      } catch {
        // Nothing to release.
      }
    }
    voiceUrlRef.current = url;
    setVoicePreview({ clip, url });
  };

  const startHold = async () => {
    setError(null);
    if (recordingRef.current) return;
    const started = await recorder.start();
    if (!started) {
      holdRef.current = null;
      pendingReleaseRef.current = null;
      return;
    }
    const pending = pendingReleaseRef.current;
    pendingReleaseRef.current = null;
    if (pending === 'cancel' || holdRef.current?.cancelled) {
      recorder.cancel();
      return;
    }
    setVoiceHint(false);
    rememberVoiceHint();
    recordingRef.current = true;
    // The finger lifted while the permission prompt was open: stop at once and
    // show the preview rather than leaving a recording running by itself.
    if (pending === 'stop' || !holdRef.current) {
      recordingRef.current = false;
      void toPreview();
    }
  };

  const endHold = (cancelled: boolean) => {
    const hold = holdRef.current;
    holdRef.current = null;
    if (!recordingRef.current) {
      pendingReleaseRef.current = cancelled || hold?.cancelled ? 'cancel' : 'stop';
      return;
    }
    if (cancelled || hold?.cancelled) {
      recordingRef.current = false;
      recorder.cancel();
      return;
    }
    recordingRef.current = false;
    void toPreview();
  };

  const cancelRecording = () => {
    detachHoldListeners();
    holdRef.current = null;
    pendingReleaseRef.current = null;
    recordingRef.current = false;
    recorder.cancel();
  };

  // The mic swaps to the recording bar as soon as recording starts, so the
  // release and slide are tracked on the window rather than on the button.
  const onMicPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (recordingRef.current || sendingVoice || uploading) return;
    suppressClickRef.current = true;
    const pointerId = event.pointerId;
    holdRef.current = { pointerId, startX: event.clientX, cancelled: false };
    setSlideOffset(0);
    detachHoldListeners();
    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const hold = holdRef.current;
      if (!hold || hold.pointerId !== pointerId) return;
      const delta = Math.min(0, moveEvent.clientX - hold.startX);
      setSlideOffset(delta);
      if (delta <= -SLIDE_CANCEL_PX && !hold.cancelled) {
        hold.cancelled = true;
        cancelRecording();
        setSlideOffset(0);
      }
    };
    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      detachHoldListeners();
      if (!holdRef.current) return;
      setSlideOffset(0);
      endHold(false);
      // The click that follows a real press must not toggle a second recording.
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 350);
    };
    const onCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== pointerId) return;
      detachHoldListeners();
      if (!holdRef.current) return;
      setSlideOffset(0);
      cancelRecording();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    holdCleanupRef.current = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
    void startHold();
  };

  // Click covers keyboard (Enter/Space), screen readers and a plain tap: it
  // starts a recording that runs until the visible Done or Cancel button.
  const onMicClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (sendingVoice || uploading) return;
    if (recordingRef.current) {
      recordingRef.current = false;
      void toPreview();
      return;
    }
    if (voicePreview) return;
    setError(null);
    void (async () => {
      const started = await recorder.start();
      if (!started) return;
      setVoiceHint(false);
      rememberVoiceHint();
      recordingRef.current = true;
    })();
  };

  const discardVoicePreview = () => {
    clearVoicePreview();
    setError(null);
  };

  const sendVoicePreview = async () => {
    if (!voicePreview || sendingVoice) return;
    const clip = voicePreview.clip;
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setSendingVoice(true);
    setError(null);
    setUploading({ name: 'Voice note', percent: 0 });
    try {
      const attachment = await uploadMedia(
        new File([clip.blob], `voice-${Date.now()}.webm`, { type: clip.mimeType }),
        {
          kind: 'VOICE',
          durationMs: clip.durationMs,
          waveform: clip.waveform,
          onProgress: (percent) => setUploading({ name: 'Voice note', percent }),
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted) return;
      await send('', [attachment], replyTargetId ? { replyToId: replyTargetId } : {});
      clearReplyTarget();
      clearVoicePreview();
    } catch (voiceError) {
      if (controller.signal.aborted) {
        notify('Upload cancelled.');
      } else {
        setError(voiceError instanceof Error ? voiceError.message : 'Voice note failed to upload');
      }
    } finally {
      if (uploadAbortRef.current === controller) {
        uploadAbortRef.current = null;
        setUploading(null);
      }
      setSendingVoice(false);
    }
  };

  const canSend = editTargetId
    ? Boolean(value.trim())
    : Boolean(value.trim()) || staged.length > 0;
  const canBeViewOnce =
    staged.length === 1 && (staged[0]?.kind === 'IMAGE' || staged[0]?.kind === 'VIDEO');

  return (
    <div
      data-composer=""
      className={cn(
        // On a phone the dock sits right below the composer and carries the
        // bottom safe-area inset; on the wide layout the composer is the last
        // row, so it carries the inset itself. No empty band between them.
        'relative border-t border-[color:var(--hairline)] bg-[color:rgba(9,5,16,0.8)] px-3 pb-3 pt-3 backdrop-blur-md transition-colors md:px-4 md:pb-[max(1rem,var(--safe-bottom))]',
        dragging && 'bg-[rgba(75,29,122,0.25)]',
      )}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (event.dataTransfer.files.length > 0) void addFiles(event.dataTransfer.files);
      }}
      onPaste={(event) => {
        const files = Array.from(event.clipboardData.files);
        if (files.length > 0) {
          event.preventDefault();
          void addFiles(files);
        }
      }}
    >
      <input
        ref={fileRef}
        type="file"
        multiple
        accept={ACCEPT}
        className="hidden"
        aria-label="Attach media files"
        onChange={(event) => {
          if (event.target.files) void addFiles(event.target.files);
          event.target.value = '';
        }}
      />

      <div className={cn(CHAT_COLUMN_CLASS, 'relative')}>
      {!online ? (
        <p
          role="status"
          className="mb-2 text-center text-xs text-[color:var(--ember)]"
        >
          {reconnecting
            ? 'Reconnecting… Messages are saved and sent when you reconnect.'
            : 'You are offline. Messages are saved and sent when you reconnect.'}
        </p>
      ) : null}

      {dragging ? (
        <p className="mb-2 text-center text-xs font-medium text-[color:var(--titan-gold-300)]">
          drop to forge an attachment
        </p>
      ) : null}

      {voiceHint && !recorder.recording && !voicePreview ? (
        <div
          data-testid="voice-hint"
          className="mb-2 flex items-center justify-between gap-2 border border-[color:var(--hairline)] bg-black/25 pl-3 pr-1"
        >
          <p className="text-xs leading-relaxed text-bone/70">
            Hold to record, slide to cancel. Release to preview the voice note.
          </p>
          <button
            type="button"
            onClick={dismissVoiceHint}
            aria-label="Dismiss recording hint"
            className="flex min-h-11 shrink-0 items-center px-2 text-xs font-medium text-[color:var(--titan-gold-300)]"
          >
            Got it
          </button>
        </div>
      ) : null}

      {uploading ? (
        <div className="mb-2">
          <div className="flex items-center justify-between gap-2 font-mono text-xs text-bone/60">
            <span className="truncate">{uploading.name}</span>
            <span className="flex shrink-0 items-center gap-1">
              <span>{uploading.percent}%</span>
              <button
                type="button"
                onClick={cancelUpload}
                aria-label="Cancel upload"
                className="flex min-h-11 items-center px-2 text-xs font-medium text-bone/70 hover:text-[color:var(--ember)]"
              >
                Cancel
              </button>
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Upload progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={uploading.percent}
            className="mt-1 h-[2px] w-full bg-white/10"
          >
            <div
              className="h-full bg-[linear-gradient(90deg,var(--titan-gold-500),var(--gem-violet))] transition-[width] duration-200"
              style={{ width: `${uploading.percent}%` }}
            />
          </div>
        </div>
      ) : null}

      {failedUploads.length > 0 ? (
        <div data-testid="failed-uploads" className="mb-2 space-y-1">
          {failedUploads.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between gap-2 border border-[color:var(--hairline)] bg-black/25 px-2 py-1"
            >
              <span className="min-w-0">
                <span className="block truncate text-xs font-medium text-bone/75">
                  {item.name}
                </span>
                <span className="block truncate text-xs text-[color:var(--ember)]">
                  {item.error}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => void retryFailedUpload(item.id)}
                  disabled={uploading !== null}
                  aria-label={`Retry upload ${item.name}`}
                  className="min-h-11 px-2 text-xs font-medium text-[color:var(--titan-gold-300)] underline decoration-dotted disabled:opacity-50"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => removeFailedUpload(item.id)}
                  aria-label={`Remove failed upload ${item.name}`}
                  className="min-h-11 px-2 text-xs font-medium text-bone/70 hover:text-[color:var(--ember)]"
                >
                  Remove
                </button>
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {staged.length > 0 ? (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          {staged.map((attachment) => {
            const isVisual = attachment.kind === 'IMAGE' || attachment.kind === 'VIDEO';
            const previewUrl = attachment.url ?? attachment.thumbnailUrl ?? null;
            return (
              <div
                key={attachment.id}
                className="flex items-center gap-2 border border-[color:var(--hairline)] bg-black/30 p-1"
              >
                {isVisual && previewUrl ? (
                  <button
                    type="button"
                    onClick={() =>
                      setStagedPreview({
                        url: previewUrl,
                        kind: attachment.kind === 'VIDEO' ? 'VIDEO' : 'IMAGE',
                        viewOnce: false,
                        attachmentId: attachment.id,
                      })
                    }
                    aria-label={`Preview ${attachment.kind === 'VIDEO' ? 'video' : 'photo'} before sending`}
                    className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden border border-[color:var(--hairline)]"
                  >
                    {attachment.thumbnailUrl ? (
                      <img
                        src={attachment.thumbnailUrl}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <GemIcon gem="amber" size={18} />
                    )}
                    <span className="absolute inset-x-0 bottom-0 bg-black/70 text-center font-mono text-xs text-bone/85">
                      Preview
                    </span>
                  </button>
                ) : attachment.thumbnailUrl ? (
                  <img
                    src={attachment.thumbnailUrl}
                    alt=""
                    className="h-14 w-14 shrink-0 object-cover"
                  />
                ) : (
                  <span className="flex h-14 w-14 shrink-0 items-center justify-center text-[color:var(--titan-gold-300)]">
                    <GemIcon gem={attachment.kind === 'VOICE' ? 'cyan' : 'amber'} size={18} />
                  </span>
                )}
                <span className="max-w-[110px]">
                  <span className="block truncate text-xs font-medium text-bone/60">
                    {attachment.kind.toLowerCase()}
                  </span>
                  <span className="block font-mono text-xs text-bone/60">
                    {formatBytes(attachment.sizeBytes)}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => removeStaged(attachment.id)}
                  aria-label="Remove attachment"
                  className="ml-1 flex h-11 w-11 shrink-0 items-center justify-center text-base text-bone/70 hover:text-[color:var(--ember)]"
                >
                  ×
                </button>
              </div>
            );
          })}

          {canBeViewOnce ? (
            <button
              type="button"
              aria-pressed={viewOnce}
              onClick={() => setViewOnce((current) => !current)}
              className={cn(
                'flex min-h-11 items-center border px-3 text-xs font-medium transition-colors',
                viewOnce
                  ? 'border-[color:var(--titan-gold-500)] bg-[rgba(201,162,39,0.16)] text-[color:var(--titan-gold-300)]'
                  : 'border-[color:var(--hairline)] text-bone/60',
              )}
            >
              view once
            </button>
          ) : null}
        </div>
      ) : null}

      {error || recorder.error ? (
        <p role="alert" className="mb-2 font-mono text-xs text-[color:var(--ember)]">
          {error ?? recorder.error}
        </p>
      ) : null}

      {editTargetId ? (
        <div
          data-testid="edit-bar"
          className="mb-2 flex items-center gap-2 border-l-2 border-[color:var(--titan-gold-500)]/70 bg-black/30 py-1 pl-2.5 pr-1"
        >
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-[color:var(--titan-gold-300)]">
              Editing message
            </p>
            <p className="truncate text-xs text-bone/60">
              {editTargetMessage?.body ?? 'Original message not loaded'}
            </p>
          </div>
          <button
            type="button"
            onClick={cancelEdit}
            aria-label="Cancel edit"
            title="Cancel edit"
            className="flex h-11 w-11 shrink-0 items-center justify-center text-base text-bone/70 hover:text-[color:var(--ember)]"
          >
            ×
          </button>
        </div>
      ) : null}

      {replyTargetId ? (
        <div
          data-testid="reply-bar"
          className="mb-2 flex items-center gap-2 border-l-2 border-[color:var(--titan-gold-500)]/70 bg-black/30 py-1 pl-2.5 pr-1"
        >
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-[color:var(--titan-gold-300)]">
              Replying to{' '}
              {replyTargetMessage?.sender?.displayName ?? 'a message'}
            </p>
            <p className="truncate text-xs text-bone/60">
              {replyTargetMessage
                ? replyBodyPreview({
                    body: replyTargetMessage.body,
                    type: replyTargetMessage.type,
                    deleted: replyTargetMessage.deletedForEveryone,
                  })
                : 'Original message not loaded'}
            </p>
          </div>
          <button
            type="button"
            onClick={clearReplyTarget}
            aria-label="Cancel reply"
            title="Cancel reply"
            className="flex h-11 w-11 shrink-0 items-center justify-center text-base text-bone/70 hover:text-[color:var(--ember)]"
          >
            ×
          </button>
        </div>
      ) : null}

      {recorder.recording ? (
        <div
          data-testid="recording-bar"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border border-[color:rgba(255,107,61,0.4)] bg-[rgba(30,8,10,0.5)] px-3 py-2"
        >
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[color:var(--ember)]" />
          <span className="shrink-0 font-mono text-xs text-bone/70">
            {clock(recorder.elapsedMs)}
          </span>
          <span className="flex h-8 min-w-[64px] flex-1 items-center gap-[2px]">
            {(recorder.levels.length > 0
              ? recorder.levels.slice(-48)
              : [0.15, 0.25, 0.15]
            ).map((level, index) => (
              <span
                key={index}
                className="w-full min-w-[1px] rounded-full bg-[color:var(--titan-gold-300)]/80"
                style={{ height: `${Math.max(12, Math.min(100, level * 100))}%` }}
              />
            ))}
          </span>
          <span className="order-last w-full font-mono text-xs text-bone/70 sm:order-none sm:w-auto">
            Slide left to cancel · release to preview
          </span>
          <span className="flex items-center gap-1">
            <button
              type="button"
              onClick={cancelRecording}
              aria-label="Cancel recording"
              className="flex min-h-11 items-center px-3 text-xs font-medium text-bone/70 hover:text-[color:var(--ember)]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (!recordingRef.current) return;
                recordingRef.current = false;
                void toPreview();
              }}
              aria-label="Finish recording"
              className="flex min-h-11 items-center border border-[color:rgba(201,162,39,0.5)] px-3 text-xs font-medium text-[color:var(--titan-gold-300)]"
            >
              Done
            </button>
          </span>
        </div>
      ) : voicePreview ? (
        <div
          data-testid="voice-preview"
          className="flex flex-col gap-2 border border-[color:var(--hairline)] bg-black/30 p-2 sm:flex-row sm:items-center"
        >
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-[color:var(--titan-gold-300)]">
              Voice note preview · {clock(voicePreview.clip.durationMs)}
            </p>
            {voicePreview.url ? (
              <audio
                controls
                src={voicePreview.url}
                aria-label="Voice note preview"
                className="mt-1 w-full"
              />
            ) : (
              <p className="mt-1 text-xs text-bone/70">
                Playback is not available here. Length {clock(voicePreview.clip.durationMs)}.
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void sendVoicePreview()}
              disabled={sendingVoice}
              aria-label="Send voice note"
              className="flex min-h-11 items-center border border-[color:rgba(201,162,39,0.5)] bg-titan px-3 text-xs font-medium text-bone disabled:opacity-50"
            >
              Send voice note
            </button>
            <button
              type="button"
              onClick={discardVoicePreview}
              disabled={sendingVoice}
              aria-label="Delete recording"
              className="flex min-h-11 items-center px-3 text-xs font-medium text-bone/70 hover:text-[color:var(--ember)] disabled:opacity-50"
            >
              Delete
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-end gap-2">
          {attachOpen ? (
            <>
              <div
                aria-hidden
                data-testid="attach-backdrop"
                className="fixed inset-0 z-20"
                onClick={() => setAttachOpen(false)}
              />
              <div
                role="menu"
                aria-label="Attach to message"
                className="absolute bottom-full left-0 z-30 mb-1 w-60 border border-[color:var(--hairline)] bg-[#0c0814] p-1 shadow-glow-gold"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => pickFiles('image/*,video/*')}
                  className="flex min-h-11 w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-bone/85 transition-colors hover:bg-[rgba(75,29,122,0.35)] hover:text-bone focus:bg-white/10 focus:outline-none"
                >
                  <GemIcon gem="amber" size={16} />
                  Photo or video
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => pickFiles('application/pdf,text/plain,application/zip,audio/*')}
                  className="flex min-h-11 w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-bone/85 transition-colors hover:bg-[rgba(75,29,122,0.35)] hover:text-bone focus:bg-white/10 focus:outline-none"
                >
                  <GemIcon gem="cyan" size={16} />
                  Document or audio
                </button>
                <p className="px-3 pb-1.5 pt-1 text-xs leading-relaxed text-bone/60">
                  You can also drag or paste a file into this chat.
                </p>
              </div>
            </>
          ) : null}
          <div className="flex items-center gap-0.5 pb-1">
            <button
              type="button"
              onClick={() => setAttachOpen((open) => !open)}
              aria-haspopup="menu"
              aria-expanded={attachOpen}
              title="Attach photo, video or file"
              aria-label="Attach media"
              className="flex h-11 w-11 items-center justify-center text-bone/70 transition-colors hover:text-[color:var(--titan-gold-300)]"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
                <path
                  d="M12 6.5v11M6.5 12h11"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </button>
            <button
              type="button"
              onPointerDown={onMicPointerDown}
              onClick={onMicClick}
              disabled={sendingVoice}
              title="Hold to record, slide left to cancel"
              aria-label="Record a voice message"
              style={
                slideOffset < 0
                  ? { transform: `translateX(${Math.max(slideOffset, -SLIDE_CANCEL_PX)}px)` }
                  : undefined
              }
              className="flex h-11 w-11 items-center justify-center text-bone/70 transition-colors hover:text-[color:var(--gem-cyan)] disabled:opacity-40"
            >
              <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden>
                <rect
                  x="9"
                  y="3.5"
                  width="6"
                  height="11"
                  rx="3"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                />
                <path
                  d="M6 11.5a6 6 0 0 0 12 0M12 17.5V21"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>

          <div className="relative flex min-w-0 flex-1 items-end border border-[color:var(--hairline)] bg-[color:rgba(5,3,10,0.6)] px-3 py-2 transition-colors focus-within:border-[color:var(--titan-gold-500)]">
            {mention && mentionPeople.length > 0 ? (
              <div
                role="listbox"
                aria-label="Mention someone in this conversation"
                className="absolute bottom-full left-0 z-20 mb-1 w-full border border-[color:var(--hairline)] bg-[color:rgba(12,8,20,0.98)] shadow-glow-gold"
              >
                {mentionPeople.map((person, index) => (
                  <button
                    key={person.id}
                    type="button"
                    role="option"
                    aria-selected={index === mentionIndex}
                    // Keep the caret in the textarea: the choice runs on mousedown.
                    onMouseDown={(event) => {
                      event.preventDefault();
                      chooseMention(person);
                    }}
                    onMouseEnter={() => setMentionIndex(index)}
                    className={cn(
                      'flex min-h-11 w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors',
                      index === mentionIndex
                        ? 'bg-[rgba(75,29,122,0.45)]'
                        : 'hover:bg-white/[0.04]',
                    )}
                  >
                    <Avatar
                      name={person.displayName}
                      src={person.avatarUrl ?? undefined}
                      size="sm"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs text-bone/85">
                        {person.displayName}
                      </span>
                      <span className="block truncate font-mono text-xs text-bone/60">
                        @{person.username}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
            <textarea
              ref={textareaRef}
              rows={1}
              value={value}
              onChange={(event) => {
                const next = event.target.value;
                signalTyping(next);
                syncMention(next, event.target.selectionStart ?? next.length);
              }}
              onClick={(event) =>
                syncMention(
                  event.currentTarget.value,
                  event.currentTarget.selectionStart ?? 0,
                )
              }
              onBlur={() => {
                setMention(null);
                setMentionIndex(0);
                getChatSocket()?.emit('typing:stop', { conversationId: conversation.id });
              }}
              onKeyDown={(event) => {
                if (mention && mentionPeople.length > 0) {
                  const last = mentionPeople.length - 1;
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setMentionIndex((current) => (current >= last ? 0 : current + 1));
                    return;
                  }
                  if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    setMentionIndex((current) => (current <= 0 ? last : current - 1));
                    return;
                  }
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    setMention(null);
                    return;
                  }
                  if (event.key === 'Enter' || event.key === 'Tab') {
                    event.preventDefault();
                    const person = mentionPeople[Math.min(mentionIndex, last)];
                    if (person) chooseMention(person);
                    return;
                  }
                }
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void submit();
                }
              }}
              placeholder="Message…"
              aria-label="Message text"
              aria-autocomplete="list"
              aria-expanded={mention !== null && mentionPeople.length > 0}
              id="composer-input"
              className="max-h-40 w-full resize-none bg-transparent text-base leading-relaxed text-bone outline-none placeholder:text-bone/60"
            />
          </div>

          <button
            type="button"
            onClick={() => void submit()}
            disabled={!canSend}
            aria-label="Send message"
            title={canSend ? 'Send (Enter)' : 'Write or attach something first'}
            className={
              canSend
                ? 'mb-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[color:rgba(201,162,39,0.5)] bg-titan text-bone shadow-[var(--glow-violet)] transition-transform duration-200 hover:scale-[1.04]'
                : 'mb-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[color:var(--hairline)] text-bone/60'
            }
          >
            <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden>
              <path
                d="M4 12 20 4l-6 16-2.6-6.4L4 12Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      )}

      <p className="mt-1.5 hidden px-1 font-mono text-xs text-bone/60 lg:block">
        Enter to send · Shift+Enter for a new line · @ to mention · hold the mic to record ·
        drag, paste or attach media
      </p>

      <Lightbox item={stagedPreview} onClose={() => setStagedPreview(null)} />
      </div>
    </div>
  );
}
