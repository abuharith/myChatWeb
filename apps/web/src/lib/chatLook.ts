/**
 * Per-chat look (WP-F F7): an accent colour and a wallpaper pattern for one
 * chat. It is stored on this device only, keyed by account and chat, and uses
 * theme tokens, so both the dark and the light theme keep their contrast.
 */
export const CHAT_ACCENTS = ['gold', 'violet', 'emerald', 'azure', 'crimson'] as const;
export type ChatAccent = (typeof CHAT_ACCENTS)[number];

export const CHAT_WALLPAPERS = ['none', 'dots', 'grid', 'dusk'] as const;
export type ChatWallpaper = (typeof CHAT_WALLPAPERS)[number];

export interface ChatLook {
  accent: ChatAccent;
  wallpaper: ChatWallpaper;
}

export const DEFAULT_CHAT_LOOK: ChatLook = { accent: 'violet', wallpaper: 'none' };

export const CHAT_ACCENT_LABELS: Record<ChatAccent, string> = {
  gold: 'Gold',
  violet: 'Violet',
  emerald: 'Emerald',
  azure: 'Azure',
  crimson: 'Crimson',
};

export const CHAT_ACCENT_VARS: Record<ChatAccent, string> = {
  gold: 'var(--titan-gold-500)',
  violet: 'var(--gem-violet)',
  emerald: 'var(--gem-emerald)',
  azure: 'var(--gem-azure)',
  crimson: 'var(--gem-crimson)',
};

export const CHAT_WALLPAPER_LABELS: Record<ChatWallpaper, string> = {
  none: 'None',
  dots: 'Dots',
  grid: 'Grid',
  dusk: 'Dusk',
};

/** Fired on window after a change, so the open chat repaints at once. */
export const CHAT_LOOK_EVENT = 'voidlink:chat-look';

export interface ChatLookEventDetail {
  conversationId: string;
  look: ChatLook;
}

export function chatLookKey(userId: string, conversationId: string): string {
  return `voidlink:chat-look:${userId}:${conversationId}`;
}

export function isChatAccent(value: unknown): value is ChatAccent {
  return typeof value === 'string' && (CHAT_ACCENTS as readonly string[]).includes(value);
}

export function isChatWallpaper(value: unknown): value is ChatWallpaper {
  return typeof value === 'string' && (CHAT_WALLPAPERS as readonly string[]).includes(value);
}

export function readChatLook(userId: string, conversationId: string): ChatLook {
  try {
    const raw = localStorage.getItem(chatLookKey(userId, conversationId));
    if (!raw) return DEFAULT_CHAT_LOOK;
    const parsed = JSON.parse(raw) as { accent?: unknown; wallpaper?: unknown };
    return {
      accent: isChatAccent(parsed.accent) ? parsed.accent : DEFAULT_CHAT_LOOK.accent,
      wallpaper: isChatWallpaper(parsed.wallpaper)
        ? parsed.wallpaper
        : DEFAULT_CHAT_LOOK.wallpaper,
    };
  } catch {
    return DEFAULT_CHAT_LOOK;
  }
}

export function writeChatLook(userId: string, conversationId: string, look: ChatLook): void {
  try {
    localStorage.setItem(chatLookKey(userId, conversationId), JSON.stringify(look));
  } catch {
    // Storage blocked: the choice still shows for this page view.
  }
  try {
    window.dispatchEvent(
      new CustomEvent<ChatLookEventDetail>(CHAT_LOOK_EVENT, {
        detail: { conversationId, look },
      }),
    );
  } catch {
    // No window (tests, server render): nothing to notify.
  }
}
