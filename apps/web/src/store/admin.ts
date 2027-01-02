import { create } from 'zustand';
import type {
  AdminReportDTO,
  AdminStatsDTO,
  AdminStorageDTO,
  AdminUserDTO,
  CreateSignupInviteInput,
  HostHealthDTO,
  ModerationActionInput,
  OldMediaCleanupResultDTO,
  OldMediaPreviewDTO,
  ReportStatus,
  SignupInviteDTO,
} from '@voidlink/shared';
import { api, ApiError } from '../lib/api';

export type ModerationChoice = 'dismiss' | 'warn' | 'ban';

interface AdminState {
  stats: AdminStatsDTO | null;
  health: HostHealthDTO | null;
  healthError: string | null;
  storage: AdminStorageDTO | null;
  storageError: string | null;
  cleanupPreview: OldMediaPreviewDTO | null;
  previewingCleanup: boolean;
  cleaningUp: boolean;
  cleanupResult: OldMediaCleanupResultDTO | null;
  cleanupError: string | null;
  reports: AdminReportDTO[];
  status: ReportStatus;
  loading: boolean;
  actingId: string | null;
  error: string | null;
  lookupName: string;
  lookup: AdminUserDTO | null;
  looking: boolean;
  /** A new recovery code just made for an account; shown once. */
  issuedRecovery: { username: string; code: string } | null;
  issuingRecovery: boolean;
  signupInvites: SignupInviteDTO[];
  creatingInvite: boolean;
  revokingInviteId: string | null;
  load: (status?: ReportStatus) => Promise<void>;
  createSignupInvite: (input: CreateSignupInviteInput) => Promise<SignupInviteDTO | null>;
  revokeSignupInvite: (id: string) => Promise<boolean>;
  act: (reportId: string, action: ModerationChoice, note?: string) => Promise<boolean>;
  lookupUser: (username: string) => Promise<void>;
  clearLookup: () => void;
  issueRecovery: (username: string) => Promise<boolean>;
  clearIssuedRecovery: () => void;
  loadStorage: () => Promise<void>;
  previewOldMedia: (olderThanDays: number) => Promise<OldMediaPreviewDTO | null>;
  runOldMediaCleanup: (olderThanDays: number) => Promise<boolean>;
  clearCleanup: () => void;
  reset: () => void;
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

export const useAdminStore = create<AdminState>((set, get) => ({
  stats: null,
  health: null,
  healthError: null,
  storage: null,
  storageError: null,
  cleanupPreview: null,
  previewingCleanup: false,
  cleaningUp: false,
  cleanupResult: null,
  cleanupError: null,
  reports: [],
  status: 'OPEN',
  loading: false,
  actingId: null,
  error: null,
  lookupName: '',
  lookup: null,
  looking: false,
  issuedRecovery: null,
  issuingRecovery: false,
  signupInvites: [],
  creatingInvite: false,
  revokingInviteId: null,

  load: async (status = get().status) => {
    set({ loading: true, status, error: null });
    try {
      const [stats, reports, health, invites, storage] = await Promise.all([
        api.get<{ stats: AdminStatsDTO }>('/v1/admin/stats'),
        api.get<{ reports: AdminReportDTO[] }>(
          `/v1/admin/reports?status=${encodeURIComponent(status)}`,
        ),
        // The health card has its own error state, so a failed probe does not
        // hide the moderation queue.
        api
          .get<{ health: HostHealthDTO }>('/v1/admin/health')
          .catch(() => null as { health: HostHealthDTO } | null),
        // The invite panel also has its own state; a failed read keeps the
        // rest of the admin screen usable.
        api
          .get<{ invites: SignupInviteDTO[] }>('/v1/admin/signup-invites')
          .catch(() => null as { invites: SignupInviteDTO[] } | null),
        // Storage has its own panel and error state too.
        api
          .get<{ storage: AdminStorageDTO }>('/v1/admin/storage')
          .catch(() => null as { storage: AdminStorageDTO } | null),
      ]);
      set({
        stats: stats.stats,
        reports: reports.reports,
        health: health?.health ?? null,
        healthError: health ? null : 'Could not load host health',
        storage: storage?.storage ?? null,
        storageError: storage ? null : 'Could not load storage use',
        signupInvites: invites?.invites ?? [],
        loading: false,
      });
    } catch (error) {
      set({ loading: false, error: messageOf(error, 'Could not load the moderation queue') });
    }
  },

  act: async (reportId, action, note) => {
    set({ actingId: reportId, error: null });
    try {
      const body: ModerationActionInput = note?.trim() ? { note: note.trim() } : {};
      const data = await api.post<{ report: AdminReportDTO }>(
        `/v1/admin/reports/${reportId}/${action}`,
        body,
      );
      set((state) => ({
        actingId: null,
        reports: state.reports.filter((report) => report.id !== reportId),
        stats:
          state.stats && state.status === 'OPEN'
            ? { ...state.stats, openReports: Math.max(0, state.stats.openReports - 1) }
            : state.stats,
        lookup: state.lookup
          ? {
              ...state.lookup,
              reports: state.lookup.reports.map((report) =>
                report.id === reportId ? data.report : report,
              ),
            }
          : null,
      }));
      return true;
    } catch (error) {
      set({ actingId: null, error: messageOf(error, 'Could not apply that action') });
      return false;
    }
  },

  lookupUser: async (username) => {
    const name = username.trim().replace(/^@/, '');
    if (!name) {
      set({ lookupName: '', lookup: null, error: null });
      return;
    }
    set({ looking: true, lookupName: name, error: null });
    try {
      const data = await api.get<{ lookup: AdminUserDTO }>(
        `/v1/admin/users/${encodeURIComponent(name)}`,
      );
      set({ looking: false, lookup: data.lookup });
    } catch (error) {
      set({
        looking: false,
        lookup: null,
        error: messageOf(error, 'Could not look up that account'),
      });
    }
  },

  clearLookup: () => set({ lookupName: '', lookup: null, looking: false }),

  issueRecovery: async (username) => {
    set({ issuingRecovery: true, error: null });
    try {
      const data = await api.post<{ recoveryCode: string }>(
        `/v1/admin/users/${encodeURIComponent(username)}/recovery-code`,
      );
      set({
        issuingRecovery: false,
        issuedRecovery: { username, code: data.recoveryCode },
      });
      return true;
    } catch (error) {
      set({ issuingRecovery: false, error: messageOf(error, 'Could not make a new recovery code') });
      return false;
    }
  },

  clearIssuedRecovery: () => set({ issuedRecovery: null }),

  loadStorage: async () => {
    try {
      const data = await api.get<{ storage: AdminStorageDTO }>('/v1/admin/storage');
      set({ storage: data.storage, storageError: null });
    } catch (error) {
      set({ storageError: messageOf(error, 'Could not load storage use') });
    }
  },

  previewOldMedia: async (olderThanDays) => {
    set({ previewingCleanup: true, cleanupError: null, cleanupResult: null });
    try {
      const data = await api.post<{ preview: OldMediaPreviewDTO }>(
        '/v1/admin/storage/cleanup/preview',
        { olderThanDays },
      );
      set({ previewingCleanup: false, cleanupPreview: data.preview });
      return data.preview;
    } catch (error) {
      set({
        previewingCleanup: false,
        cleanupError: messageOf(error, 'Could not count old media'),
      });
      return null;
    }
  },

  runOldMediaCleanup: async (olderThanDays) => {
    set({ cleaningUp: true, cleanupError: null });
    try {
      const data = await api.post<{ result: OldMediaCleanupResultDTO }>(
        '/v1/admin/storage/cleanup',
        { olderThanDays, confirm: true },
      );
      set({ cleaningUp: false, cleanupResult: data.result, cleanupPreview: null });
      void get().loadStorage();
      return true;
    } catch (error) {
      set({ cleaningUp: false, cleanupError: messageOf(error, 'Could not delete old media') });
      return false;
    }
  },

  clearCleanup: () => set({ cleanupPreview: null, cleanupResult: null, cleanupError: null }),

  createSignupInvite: async (input) => {
    set({ creatingInvite: true, error: null });
    try {
      const data = await api.post<{ invite: SignupInviteDTO }>(
        '/v1/admin/signup-invites',
        input,
      );
      set((state) => ({
        creatingInvite: false,
        signupInvites: [data.invite, ...state.signupInvites],
      }));
      return data.invite;
    } catch (error) {
      set({ creatingInvite: false, error: messageOf(error, 'Could not make an invite code') });
      return null;
    }
  },

  revokeSignupInvite: async (id) => {
    set({ revokingInviteId: id, error: null });
    try {
      const data = await api.post<{ invite: SignupInviteDTO }>(
        `/v1/admin/signup-invites/${encodeURIComponent(id)}/revoke`,
        {},
      );
      set((state) => ({
        revokingInviteId: null,
        signupInvites: state.signupInvites.map((invite) =>
          invite.id === id ? data.invite : invite,
        ),
      }));
      return true;
    } catch (error) {
      set({ revokingInviteId: null, error: messageOf(error, 'Could not revoke that invite code') });
      return false;
    }
  },

  reset: () =>
    set({
      stats: null,
      health: null,
      healthError: null,
      storage: null,
      storageError: null,
      cleanupPreview: null,
      previewingCleanup: false,
      cleaningUp: false,
      cleanupResult: null,
      cleanupError: null,
      reports: [],
      status: 'OPEN',
      loading: false,
      actingId: null,
      error: null,
      lookupName: '',
      lookup: null,
      looking: false,
      issuedRecovery: null,
      issuingRecovery: false,
      signupInvites: [],
      creatingInvite: false,
      revokingInviteId: null,
    }),
}));
