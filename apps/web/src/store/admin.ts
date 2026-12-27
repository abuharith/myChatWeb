import { create } from 'zustand';
import type {
  AdminReportDTO,
  AdminStatsDTO,
  AdminUserDTO,
  HostHealthDTO,
  ModerationActionInput,
  ReportStatus,
} from '@voidlink/shared';
import { api, ApiError } from '../lib/api';

export type ModerationChoice = 'dismiss' | 'warn' | 'ban';

interface AdminState {
  stats: AdminStatsDTO | null;
  health: HostHealthDTO | null;
  healthError: string | null;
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
  load: (status?: ReportStatus) => Promise<void>;
  act: (reportId: string, action: ModerationChoice, note?: string) => Promise<boolean>;
  lookupUser: (username: string) => Promise<void>;
  clearLookup: () => void;
  issueRecovery: (username: string) => Promise<boolean>;
  clearIssuedRecovery: () => void;
  reset: () => void;
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

export const useAdminStore = create<AdminState>((set, get) => ({
  stats: null,
  health: null,
  healthError: null,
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

  load: async (status = get().status) => {
    set({ loading: true, status, error: null });
    try {
      const [stats, reports, health] = await Promise.all([
        api.get<{ stats: AdminStatsDTO }>('/v1/admin/stats'),
        api.get<{ reports: AdminReportDTO[] }>(
          `/v1/admin/reports?status=${encodeURIComponent(status)}`,
        ),
        // The health card has its own error state, so a failed probe does not
        // hide the moderation queue.
        api
          .get<{ health: HostHealthDTO }>('/v1/admin/health')
          .catch(() => null as { health: HostHealthDTO } | null),
      ]);
      set({
        stats: stats.stats,
        reports: reports.reports,
        health: health?.health ?? null,
        healthError: health ? null : 'Could not load host health',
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

  reset: () =>
    set({
      stats: null,
      health: null,
      healthError: null,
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
    }),
}));
