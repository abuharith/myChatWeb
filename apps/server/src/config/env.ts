import { z } from 'zod';

const DEV_ACCESS_SECRET = 'dev-only-access-secret-do-not-use-in-production';
const DEV_REFRESH_SECRET = 'dev-only-refresh-secret-do-not-use-in-production';

/** Minimum usable window for a view-once link; 0 means "purge at the next sweep". */
export const MIN_VIEW_ONCE_GRACE_SECONDS = 30;

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  DATABASE_URL: z
    .string()
    .default('postgresql://voidlink:voidlink@127.0.0.1:55432/voidlink'),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  JWT_ACCESS_SECRET: z.string().default(DEV_ACCESS_SECRET),
  JWT_REFRESH_SECRET: z.string().default(DEV_REFRESH_SECRET),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().default(30),
  COOKIE_SECURE: z
    .string()
    .default('false')
    .transform((value) => value === 'true'),
  /** Invite-only sign-up (WP-F F1); unset means on in production, off otherwise. */
  INVITE_ONLY: z
    .string()
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
  /** Server-side link preview fetch (WP-F F4); unset means on outside tests. */
  LINK_PREVIEWS: z
    .string()
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
  REDIS_URL: z.string().optional(),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  // Host health card (H6). Read-only checks, shown to admins only.
  /** Filesystem path to measure for free space (the API container root by default). */
  DISK_PATH: z.string().default('/'),
  DISK_WARN_PERCENT: z.coerce.number().int().min(1).max(100).default(85),
  /** Folder with database dumps; mounted read-only in the API container. */
  BACKUP_DIR: z.string().default('backups'),
  BACKUP_MAX_AGE_HOURS: z.coerce.number().min(1).default(48),
  /** Internal LiveKit URL (http://livekit:7880 in compose); falls back to LIVEKIT_URL. */
  LIVEKIT_HEALTH_URL: z.string().url().optional(),
  /** coturn host to connect to (coturn in compose); falls back to the TURN_URL host. */
  COTURN_HEALTH_HOST: z.string().optional(),
  COTURN_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).default(3478),

  // S3-compatible object storage (MinIO locally, Cloudflare R2 in production).
  S3_ENDPOINT: z.string().optional(),
  /** Endpoint embedded in presigned upload URLs (must be reachable by browsers). */
  S3_PUBLIC_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_BUCKET: z.string().default('voidlink-media'),
  S3_FORCE_PATH_STYLE: z
    .string()
    .default('true')
    .transform((value) => value !== 'false'),
  /** Development only: run an in-process S3 API instead of MinIO. */
  S3_EMBEDDED: z
    .string()
    .default('false')
    .transform((value) => value === 'true'),
  /** Presigned upload links stay short-lived: 15 minutes at most. */
  UPLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(900),
  MEDIA_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(3600),
  MEDIA_SIGNING_SECRET: z.string().optional(),
  /** Background job that deletes burned view-once / deleted / orphaned media. */
  MEDIA_SWEEP_DISABLED: z
    .string()
    .default('false')
    .transform((value) => value === 'true'),
  MEDIA_SWEEP_INTERVAL_SECONDS: z.coerce.number().int().min(30).default(3600),
  MEDIA_SWEEP_BATCH: z.coerce.number().int().min(1).max(1000).default(200),
  /** Keep burned view-once objects long enough for the issued URL to be used. */
  MEDIA_VIEW_ONCE_GRACE_SECONDS: z.coerce.number().int().min(0).default(300),
  /** Unsent attachments (uploaded but never posted) are reclaimed after this. */
  MEDIA_ORPHAN_GRACE_SECONDS: z.coerce.number().int().min(0).default(86_400),
  /** Background job that expires stories after 24 hours and purges their media. */
  STORY_SWEEP_DISABLED: z
    .string()
    .default('false')
    .transform((value) => value === 'true'),
  STORY_SWEEP_INTERVAL_SECONDS: z.coerce.number().int().min(30).default(900),
  STORY_SWEEP_BATCH: z.coerce.number().int().min(1).max(1000).default(200),
  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),

  // Calls: coturn credentials for both transports, LiveKit for group SFU calls.
  /** A single TURN URL (or comma-separated list); blank runs STUN-only. */
  TURN_URL: z.string().optional(),
  TURN_SECRET: z.string().optional(),
  TURN_CREDENTIAL_TTL: z.coerce.number().int().min(60).max(86_400).default(3600),
  STUN_URLS: z.string().default('stun:stun.l.google.com:19302'),
  LIVEKIT_URL: z.string().url().optional(),
  LIVEKIT_API_KEY: z.string().optional(),
  LIVEKIT_API_SECRET: z.string().optional(),
  MAX_CALL_PARTICIPANTS: z.coerce.number().int().min(1).max(32).default(8),
  CALL_RING_TIMEOUT_SECONDS: z.coerce.number().int().min(5).max(300).default(45),
  CALL_DISCONNECT_GRACE_SECONDS: z.coerce.number().int().min(0).max(300).default(15),

  // Web Push. Without both keys the API still stores subscriptions but cannot
  // deliver, so /v1/push/key reports enabled: false and the client hides the option.
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:ops@voidlink.app'),
});

const parsed = schema
  .superRefine((value, ctx) => {
    const grace = value.MEDIA_VIEW_ONCE_GRACE_SECONDS;
    if (grace > 0 && grace < MIN_VIEW_ONCE_GRACE_SECONDS) {
      ctx.addIssue({
        code: 'custom',
        path: ['MEDIA_VIEW_ONCE_GRACE_SECONDS'],
        message: `must be 0 (no grace) or at least ${MIN_VIEW_ONCE_GRACE_SECONDS}s, otherwise view-once links are purged while still valid`,
      });
    }

    // Calls degrade to STUN-only / P2P when these are unset, but a half-configured
    // TURN or LiveKit setup would fail at call time rather than at boot.
    if (Boolean(value.TURN_URL) !== Boolean(value.TURN_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: [value.TURN_URL ? 'TURN_SECRET' : 'TURN_URL'],
        message: 'TURN_URL and TURN_SECRET must be set together (or both left blank)',
      });
    }
    if (Boolean(value.VAPID_PUBLIC_KEY) !== Boolean(value.VAPID_PRIVATE_KEY)) {
      ctx.addIssue({
        code: 'custom',
        path: [value.VAPID_PUBLIC_KEY ? 'VAPID_PRIVATE_KEY' : 'VAPID_PUBLIC_KEY'],
        message: 'VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set together',
      });
    }
    const livekit = [value.LIVEKIT_URL, value.LIVEKIT_API_KEY, value.LIVEKIT_API_SECRET];
    if (livekit.some(Boolean) && !livekit.every(Boolean)) {
      ctx.addIssue({
        code: 'custom',
        path: ['LIVEKIT_URL'],
        message: 'LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET must be set together',
      });
    }
  })
  .safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

if (env.NODE_ENV === 'production') {
  if (env.JWT_ACCESS_SECRET === DEV_ACCESS_SECRET || env.JWT_REFRESH_SECRET === DEV_REFRESH_SECRET) {
    throw new Error('Refusing to start in production with development JWT secrets');
  }
  if (!env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
    throw new Error('S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required in production');
  }
}

export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
/** Sign-up needs an invite code except for the very first account on an empty server. */
export const inviteOnly = env.INVITE_ONLY ?? env.NODE_ENV === 'production';
/** Link previews are fetched on send in production and development, not in tests. */
export const linkPreviewsEnabled = env.LINK_PREVIEWS ?? env.NODE_ENV !== 'test';
