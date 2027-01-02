export const LIMITS = {
  usernameMin: 3,
  usernameMax: 32,
  displayNameMax: 64,
  passwordMin: 10,
  passwordMax: 128,
  messageMax: 4000,
  groupTitleMax: 80,
  groupDescriptionMax: 280,
  groupMembersMax: 50,
  pageSizeDefault: 30,
  pageSizeMax: 60,
  typingTtlMs: 4000,
  accessTokenTtl: '15m',
  media: {
    maxAttachments: 10,
    waveformMaxPeaks: 128,
    imageMaxBytes: 15 * 1024 * 1024,
    videoMaxBytes: 100 * 1024 * 1024,
    audioMaxBytes: 25 * 1024 * 1024,
    voiceMaxBytes: 25 * 1024 * 1024,
    fileMaxBytes: 25 * 1024 * 1024,
  },
} as const;

/**
 * `ts_headline` marks matched terms with these control characters instead of
 * HTML tags, so a message body can never inject markup into a snippet.
 */
/** Most chats one account can pin at once; pinned chats sort first in the list. */
export const MAX_PINNED_CONVERSATIONS = 5;

export const SEARCH_HIGHLIGHT = { open: '\u0001', close: '\u0002' } as const;

export const SOCKET_NAMESPACES = {
  chat: '/chat',
  presence: '/presence',
  signaling: '/signaling',
} as const;

export const RATE_LIMITS = {
  auth: 10,
  inviteAttempts: 10,
  session: 60,
  admin: 60,
  messages: 30,
  calls: 6,
  export: 5,
  general: 300,
} as const;
