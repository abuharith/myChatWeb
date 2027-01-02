import type { Request, Response } from 'express';
import {
  adminReportQuerySchema,
  createSignupInviteSchema,
  moderationActionSchema,
  oldMediaCleanupSchema,
  oldMediaPreviewSchema,
  type ModerationActionInput,
} from '@voidlink/shared';
import { unauthorized } from '../../lib/errors';
import * as adminService from '../../services/admin.service';
import { hostHealth } from '../../services/host-health.service';
import * as storageService from '../../services/storage.service';

export async function reports(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const query = adminReportQuerySchema.parse(req.query);
  res.json({ data: { reports: await adminService.reports(query) } });
}

export async function dismiss(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = moderationActionSchema.parse(req.body ?? {}) as ModerationActionInput;
  const report = await adminService.dismiss(req.auth.userId, req.params.id ?? '', input);
  res.json({ data: { report } });
}

export async function warn(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = moderationActionSchema.parse(req.body ?? {}) as ModerationActionInput;
  const report = await adminService.warn(req.auth.userId, req.params.id ?? '', input);
  res.json({ data: { report } });
}

export async function ban(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = moderationActionSchema.parse(req.body ?? {}) as ModerationActionInput;
  const report = await adminService.ban(req.auth.userId, req.params.id ?? '', input);
  res.json({ data: { report } });
}

export async function newRecoveryCode(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const data = await adminService.issueRecoveryCode(req.auth.userId, req.params.username ?? '');
  res.json({ data });
}

export async function user(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: { lookup: await adminService.lookup(req.params.username ?? '') } });
}

export async function signupInvites(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: { invites: await adminService.listSignupInvites() } });
}

export async function createSignupInvite(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = createSignupInviteSchema.parse(req.body ?? {});
  const invite = await adminService.createSignupInvite(req.auth.userId, input);
  res.status(201).json({ data: { invite } });
}

export async function revokeSignupInvite(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const invite = await adminService.revokeSignupInvite(req.params.id ?? '');
  res.json({ data: { invite } });
}

export async function stats(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: { stats: await adminService.stats() } });
}

/** Read-only host checks for the admin health card; changes nothing. */
export async function health(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: { health: await hostHealth() } });
}

/** Storage report for the admin screen: totals, top accounts, largest files, disk. */
export async function storage(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: { storage: await storageService.storageReport() } });
}

/** Dry run for the old-media cleanup: counts only, deletes nothing. */
export async function previewOldMedia(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = oldMediaPreviewSchema.parse(req.body ?? {});
  res.json({
    data: { preview: await storageService.previewOldMedia(input.olderThanDays) },
  });
}

/** Deletes chat media older than N days; the body must carry `confirm: true`. */
export async function deleteOldMedia(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = oldMediaCleanupSchema.parse(req.body ?? {});
  res.json({
    data: {
      result: await storageService.deleteOldMedia(req.auth.userId, input.olderThanDays),
    },
  });
}
