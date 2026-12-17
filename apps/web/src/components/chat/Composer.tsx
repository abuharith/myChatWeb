import { useEffect, useRef, useState } from 'react';
import type { AttachmentDTO, ConversationDTO, UserSummaryDTO } from '@voidlink/shared';
import { formatBytes } from '../../lib/format';
import { replyBodyPreview } from '../../lib/reply';
import { cn } from '../../lib/cn';
import { uploadMedia } from '../../lib/media';
import { matchMentionPeople, mentionQueryAt, type MentionQuery } from '../../lib/mentions';
import { useVoiceRecorder } from '../../hooks/useVoiceRecorder';
import { useChatStore } from '../../store/chat';
import { useAuthStore } from '../../store/auth';
import { getChatSocket } from '../../lib/socket';
import { Avatar } from '../ui/Avatar';
import { GemIcon } from '../ui/GemIcon';

const TYPING_INTERVAL = 2200;
const ACCEPT = 'image/*,video/*,audio/*,application/pdf,text/plain,application/zip';

function clock(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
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

  const send = useChatStore((state) => state.send);
  const online = useChatStore((state) => state.online);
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

  useEffect(() => {
    setValue('');
    setStaged([]);
    setViewOnce(false);
    setError(null);
    setMention(null);
    setMentionIndex(0);
    lastTypingRef.current = 0;
  }, [conversation.id]);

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
    setValue('');
    setError(null);
    setMention(null);
    setMentionIndex(0);
  };

  const addFiles = async (files: FileList | File[]) => {
    const room = 10 - staged.length;
    const list = Array.from(files).slice(0, Math.max(0, room));
    if (list.length === 0) return;
    setError(null);

    for (const file of list) {
      setUploading({ name: file.name, percent: 0 });
      try {
        const attachment = await uploadMedia(file, {
          onProgress: (percent) => setUploading({ name: file.name, percent }),
        });
        setStaged((current) => [...current, attachment]);
      } catch (uploadError) {
        setError(uploadError instanceof Error ? uploadError.message : 'Upload failed');
      } finally {
        setUploading(null);
      }
    }
  };

  const removeStaged = (id: string) => {
    setStaged((current) => current.filter((attachment) => attachment.id !== id));
    if (staged.length <= 1) setViewOnce(false);
  };

  const signalTyping = (next: string) => {
    setValue(next);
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

  const finishRecording = async () => {
    const clip = await recorder.stop();
    if (!clip) return;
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
        },
      );
      await send(
        '',
        [attachment],
        replyTargetId ? { replyToId: replyTargetId } : {},
      );
      clearReplyTarget();
    } catch (voiceError) {
      setError(
        voiceError instanceof Error ? voiceError.message : 'Voice note failed to upload',
      );
    } finally {
      setUploading(null);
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
      className={cn(
        'relative border-t border-[color:var(--hairline)] bg-[color:rgba(9,5,16,0.8)] px-3 pb-24 pt-3 backdrop-blur-md transition-colors md:px-4 md:pb-4',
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

      {!online ? (
        <p className="mb-2 text-center font-mono text-[0.6rem] text-[color:var(--ember)]/80">
          offline · messages queue and send on reconnect
        </p>
      ) : null}

      {dragging ? (
        <p className="mb-2 text-center font-mono text-[0.6rem] uppercase tracking-[0.16em] text-[color:var(--titan-gold-300)]">
          drop to forge an attachment
        </p>
      ) : null}

      {uploading ? (
        <div className="mb-2">
          <div className="flex items-center justify-between font-mono text-[0.58rem] text-bone/50">
            <span className="truncate">{uploading.name}</span>
            <span>{uploading.percent}%</span>
          </div>
          <div className="mt-1 h-[2px] w-full bg-white/10">
            <div
              className="h-full bg-[linear-gradient(90deg,var(--titan-gold-500),var(--gem-violet))] transition-[width] duration-200"
              style={{ width: `${uploading.percent}%` }}
            />
          </div>
        </div>
      ) : null}

      {staged.length > 0 ? (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          {staged.map((attachment) => (
            <div
              key={attachment.id}
              className="flex items-center gap-2 border border-[color:var(--hairline)] bg-black/30 p-1 pr-1.5"
            >
              {attachment.thumbnailUrl ? (
                <img
                  src={attachment.thumbnailUrl}
                  alt=""
                  className="h-9 w-9 object-cover"
                />
              ) : (
                <span className="flex h-9 w-9 items-center justify-center text-[color:var(--titan-gold-300)]">
                  <GemIcon gem={attachment.kind === 'VOICE' ? 'cyan' : 'amber'} size={16} />
                </span>
              )}
              <span className="max-w-[120px]">
                <span className="block truncate font-mono text-[0.58rem] uppercase tracking-[0.1em] text-bone/60">
                  {attachment.kind.toLowerCase()}
                </span>
                <span className="block font-mono text-[0.55rem] text-bone/35">
                  {formatBytes(attachment.sizeBytes)}
                </span>
              </span>
              <button
                type="button"
                onClick={() => removeStaged(attachment.id)}
                aria-label="Remove attachment"
                className="ml-1 flex h-6 w-6 items-center justify-center text-bone/40 hover:text-[color:var(--ember)]"
              >
                ×
              </button>
            </div>
          ))}

          {canBeViewOnce ? (
            <button
              type="button"
              aria-pressed={viewOnce}
              onClick={() => setViewOnce((current) => !current)}
              className={cn(
                'border px-2 py-1 font-mono text-[0.55rem] uppercase tracking-[0.12em] transition-colors',
                viewOnce
                  ? 'border-[color:var(--titan-gold-500)] bg-[rgba(201,162,39,0.16)] text-[color:var(--titan-gold-300)]'
                  : 'border-[color:var(--hairline)] text-bone/45',
              )}
            >
              view once
            </button>
          ) : null}
        </div>
      ) : null}

      {error || recorder.error ? (
        <p className="mb-2 font-mono text-[0.6rem] text-[color:var(--ember)]">
          {error ?? recorder.error}
        </p>
      ) : null}

      {editTargetId ? (
        <div
          data-testid="edit-bar"
          className="mb-2 flex items-center gap-2 border-l-2 border-[color:var(--titan-gold-500)]/70 bg-black/30 py-1 pl-2.5 pr-1.5"
        >
          <div className="min-w-0 flex-1">
            <p className="text-[0.65rem] font-medium text-[color:var(--titan-gold-300)]">
              Editing message
            </p>
            <p className="truncate text-xs text-bone/55">
              {editTargetMessage?.body ?? 'Original message not loaded'}
            </p>
          </div>
          <button
            type="button"
            onClick={cancelEdit}
            aria-label="Cancel edit"
            title="Cancel edit"
            className="flex h-6 w-6 shrink-0 items-center justify-center text-bone/40 hover:text-[color:var(--ember)]"
          >
            ×
          </button>
        </div>
      ) : null}

      {replyTargetId ? (
        <div
          data-testid="reply-bar"
          className="mb-2 flex items-center gap-2 border-l-2 border-[color:var(--titan-gold-500)]/70 bg-black/30 py-1 pl-2.5 pr-1.5"
        >
          <div className="min-w-0 flex-1">
            <p className="text-[0.65rem] font-medium text-[color:var(--titan-gold-300)]">
              Replying to{' '}
              {replyTargetMessage?.sender?.displayName ?? 'a message'}
            </p>
            <p className="truncate text-xs text-bone/55">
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
            className="flex h-6 w-6 shrink-0 items-center justify-center text-bone/40 hover:text-[color:var(--ember)]"
          >
            ×
          </button>
        </div>
      ) : null}

      {recorder.recording ? (
        <div className="flex items-center gap-3 border border-[color:rgba(255,107,61,0.4)] bg-[rgba(30,8,10,0.5)] px-3 py-2">
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[color:var(--ember)]" />
          <span className="shrink-0 font-mono text-[0.65rem] text-bone/70">
            {clock(recorder.elapsedMs)}
          </span>
          <span className="flex h-8 min-w-0 flex-1 items-center gap-[2px]">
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
          <button
            type="button"
            onClick={recorder.cancel}
            aria-label="Cancel recording"
            className="shrink-0 px-2 py-1 font-mono text-[0.58rem] uppercase tracking-[0.12em] text-bone/50"
          >
            cancel
          </button>
          <button
            type="button"
            onClick={() => void finishRecording()}
            aria-label="Send voice message"
            disabled={sendingVoice}
            className="shrink-0 border border-[color:rgba(201,162,39,0.5)] px-3 py-1 font-mono text-[0.58rem] uppercase tracking-[0.12em] text-[color:var(--titan-gold-300)] disabled:opacity-50"
          >
            send
          </button>
        </div>
      ) : (
        <div className="flex items-end gap-2">
          <div className="flex items-center gap-0.5 pb-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              title="Attach photo, video or file"
              aria-label="Attach media"
              className="flex h-8 w-8 items-center justify-center text-bone/50 transition-colors hover:text-[color:var(--titan-gold-300)]"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden>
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
              onClick={() => void recorder.start()}
              title="Record a voice message"
              aria-label="Record a voice message"
              className="flex h-8 w-8 items-center justify-center text-bone/50 transition-colors hover:text-[color:var(--gem-cyan)]"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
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
                      'flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors',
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
                      <span className="block truncate font-mono text-[0.55rem] text-bone/40">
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
              placeholder={`Message ${conversation.title ?? conversation.peer?.displayName ?? 'the channel'}…`}
              aria-label="Message text"
              aria-autocomplete="list"
              aria-expanded={mention !== null && mentionPeople.length > 0}
              className="max-h-40 w-full resize-none bg-transparent text-sm leading-relaxed text-bone outline-none placeholder:text-bone/25"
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
                ? 'mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[color:rgba(201,162,39,0.5)] bg-titan text-bone shadow-[var(--glow-violet)] transition-transform duration-200 hover:scale-[1.04]'
                : 'mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[color:var(--hairline)] text-bone/30'
            }
          >
            <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden>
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

      <p className="mt-1.5 hidden px-1 font-mono text-[0.55rem] text-bone/20 md:block">
        Enter to send · Shift+Enter for a new line · @ to mention · drag, paste or attach
        media
      </p>
    </div>
  );
}
