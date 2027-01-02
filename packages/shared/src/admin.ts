import { z } from 'zod';
import type { ReportCategory, ReportStatus } from './contacts';
import type { AttachmentKind, UserSummaryDTO } from './events';

export type UserRole = 'USER' | 'MODERATOR' | 'ADMIN';
export type ModerationActionKind =
  | 'BAN'
  | 'UNBAN'
  | 'WARN'
  | 'DELETE_MESSAGE'
  | 'DISMISS_REPORT'
  | 'RESET_RECOVERY'
  | 'DELETE_OLD_MEDIA';

export const reportStatusSchema = z.enum(['OPEN', 'REVIEWING', 'RESOLVED', 'DISMISSED']);

/** `GET /v1/admin/reports` — the queue, newest first. */
export const adminReportQuerySchema = z.object({
  status: reportStatusSchema.default('OPEN'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type AdminReportQuery = z.infer<typeof adminReportQuerySchema>;

/** `POST /v1/admin/reports/:id/dismiss|warn|ban` — an optional moderator note. */
export const moderationActionSchema = z.object({
  note: z.string().trim().max(500).optional(),
});

export type ModerationActionInput = z.infer<typeof moderationActionSchema>;

export interface AdminReportDTO {
  id: string;
  status: ReportStatus;
  category: ReportCategory;
  details: string | null;
  createdAt: string;
  reporter: UserSummaryDTO;
  targetUser: UserSummaryDTO | null;
  targetMessage: {
    id: string;
    conversationId: string;
    body: string | null;
    createdAt: string;
    sender: UserSummaryDTO | null;
  } | null;
  handledBy: UserSummaryDTO | null;
  handledAt: string | null;
  resolutionNote: string | null;
}

export interface ModerationActionDTO {
  id: string;
  action: ModerationActionKind;
  reason: string | null;
  createdAt: string;
  actor: { id: string; username: string; displayName: string } | null;
}

export interface AdminUserDTO {
  user: UserSummaryDTO & {
    role: UserRole;
    bannedAt: string | null;
    banReason: string | null;
    createdAt: string;
  };
  /** Reports where this account is the target, newest first. */
  reports: AdminReportDTO[];
  /** Moderation actions taken against this account, newest first. */
  actions: ModerationActionDTO[];
}

export interface AdminDayCount {
  /** UTC day, `YYYY-MM-DD`. */
  day: string;
  count: number;
}

export interface AdminStatsDTO {
  totalUsers: number;
  openReports: number;
  messagesPerDay: AdminDayCount[];
  callsPerDay: AdminDayCount[];
}

/** `GET /v1/admin/health` — read-only host checks for the admin health card. */
export type HostHealthStatus = 'ok' | 'warn' | 'down';

export interface HostHealthProbeDTO {
  configured: boolean;
  ok: boolean | null;
  latencyMs: number | null;
  error?: string;
}

/** Sign-up invite state: `VALID` can still be used, the rest cannot. */
export type SignupInviteState = 'VALID' | 'EXPIRED' | 'REVOKED' | 'USED';

/** An admin-made sign-up code. Only admins ever see this list. */
export interface SignupInviteDTO {
  id: string;
  code: string;
  maxUses: number;
  uses: number;
  expiresAt: string | null;
  revokedAt: string | null;
  state: SignupInviteState;
  createdAt: string;
  createdBy: { id: string; username: string } | null;
}

/** `POST /v1/admin/signup-invites` — one-time by default, 7 days by default. */
export const createSignupInviteSchema = z.object({
  maxUses: z.number().int().min(1).max(500).default(1),
  expiresInHours: z.number().int().min(1).max(2160).default(168),
});

export type CreateSignupInviteInput = z.infer<typeof createSignupInviteSchema>;

/** One account's share of chat media, from the bytes recorded in the database. */
export interface AdminStorageUserDTO {
  userId: string | null;
  username: string | null;
  displayName: string | null;
  fileCount: number;
  bytes: number;
}

/** One of the largest chat attachments the admin storage view lists. */
export interface AdminStorageFileDTO {
  id: string;
  kind: AttachmentKind;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  viewOnce: boolean;
  owner: { id: string; username: string; displayName: string } | null;
}

export interface AdminStorageDiskDTO {
  ok: boolean;
  path: string;
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  usedPercent: number;
  warnAtPercent: number;
}

/** `GET /v1/admin/storage` — media use from the database and the host disk. */
export interface AdminStorageDTO {
  total: { attachments: number; bytes: number };
  users: AdminStorageUserDTO[];
  largest: AdminStorageFileDTO[];
  /** Null when the host disk could not be read. */
  disk: AdminStorageDiskDTO | null;
  generatedAt: string;
}

/** `POST /v1/admin/storage/cleanup/preview` — a dry run: counts only, deletes nothing. */
export const oldMediaPreviewSchema = z.object({
  olderThanDays: z.coerce.number().int().min(1).max(3650).default(30),
});

export type OldMediaPreviewInput = z.infer<typeof oldMediaPreviewSchema>;

export interface OldMediaPreviewDTO {
  olderThanDays: number;
  cutoff: string;
  /** Attachments older than the cutoff that can be removed now. */
  attachments: number;
  bytes: number;
}

/** `POST /v1/admin/storage/cleanup` — deletes old media only with `confirm: true`. */
export const oldMediaCleanupSchema = z.object({
  olderThanDays: z.coerce.number().int().min(1).max(3650).default(30),
  confirm: z.literal(true),
});

export type OldMediaCleanupInput = z.infer<typeof oldMediaCleanupSchema>;

export interface OldMediaCleanupResultDTO {
  olderThanDays: number;
  cutoff: string;
  /** Attachments whose stored objects were removed in this run. */
  removed: number;
  bytes: number;
  failures: number;
  /** Attachments older than the cutoff that are still left (run again). */
  remaining: number;
}

export interface HostHealthDTO {
  status: HostHealthStatus;
  checkedAt: string;
  api: { ok: true; uptimeSeconds: number };
  database: { ok: boolean; latencyMs: number | null; error?: string };
  storage: { ok: boolean; latencyMs: number | null; error?: string };
  livekit: HostHealthProbeDTO;
  coturn: HostHealthProbeDTO;
  disk: {
    ok: boolean;
    path: string;
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
    usedPercent: number;
    warnAtPercent: number;
  };
  backup: {
    ok: boolean;
    dir: string;
    newestAt: string | null;
    ageHours: number | null;
    maxAgeHours: number;
  };
}
