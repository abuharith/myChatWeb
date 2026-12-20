export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** Call timer text: `0:07`, `4:05`, `1:02:05`. */
export function formatElapsed(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${rest}`;
  return `${minutes}:${rest}`;
}

export function formatDay(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function formatLastSeen(iso: string | null): string {
  if (!iso) return 'a while ago';
  const diff = Date.now() - Date.parse(iso);
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface CallPreview {
  kind?: string | null;
  status?: string | null;
  durationSeconds?: number | null;
}

export function previewOf(
  body: string | null,
  type: string,
  senderIsMe: boolean,
  call?: CallPreview | null,
): string {
  if (type === 'VOICE') return 'Voice message';
  if (type === 'IMAGE') return 'Photo';
  if (type === 'VIDEO') return 'Video';
  if (type === 'FILE') return 'File';
  if (type === 'CALL') {
    const noun = call?.kind === 'VIDEO' ? 'Video call' : 'Audio call';
    if (call?.status === 'MISSED') return 'Missed call';
    if (call?.status === 'DECLINED') return 'Call declined';
    if (call?.status === 'BUSY') return 'Call busy';
    if (call?.status === 'FAILED') return 'Call failed';
    if (call?.status === 'RINGING' || call?.status === 'ACTIVE') return `${noun} in progress`;
    const seconds = call?.durationSeconds;
    if (seconds && seconds > 0) {
      const minutes = Math.floor(seconds / 60);
      return `${noun} · ${minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`}`;
    }
    return noun;
  }
  if (!body) return 'Message';
  return senderIsMe ? `You: ${body}` : body;
}
