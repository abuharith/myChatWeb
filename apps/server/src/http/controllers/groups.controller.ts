import type { Request, Response } from 'express';
import {
  addGroupMemberSchema,
  createInviteSchema,
  muteConversationSchema,
  setGroupMemberRoleSchema,
  updateGroupSchema,
} from '@voidlink/shared';
import { unauthorized } from '../../lib/errors';
import * as groupService from '../../services/group.service';

export async function updateInfo(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = updateGroupSchema.parse(req.body ?? {});
  const conversation = await groupService.updateInfo(
    req.auth.userId,
    req.params.id ?? '',
    input,
  );
  res.json({ data: { conversation } });
}

export async function addMember(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = addGroupMemberSchema.parse(req.body ?? {});
  const conversation = await groupService.addMember(
    req.auth.userId,
    req.params.id ?? '',
    input,
  );
  res.json({ data: { conversation } });
}

export async function removeMember(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const conversation = await groupService.removeMember(
    req.auth.userId,
    req.params.id ?? '',
    req.params.userId ?? '',
  );
  res.json({ data: { conversation } });
}

export async function setMemberRole(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = setGroupMemberRoleSchema.parse(req.body ?? {});
  const conversation = await groupService.setMemberRole(
    req.auth.userId,
    req.params.id ?? '',
    req.params.userId ?? '',
    input,
  );
  res.json({ data: { conversation } });
}

export async function createInvite(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = createInviteSchema.parse(req.body ?? {});
  const invite = await groupService.createInvite(
    req.auth.userId,
    req.params.id ?? '',
    input,
  );
  res.status(201).json({ data: { invite } });
}

export async function listInvites(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const invites = await groupService.listInvites(req.auth.userId, req.params.id ?? '');
  res.json({ data: { invites } });
}

export async function revokeInvite(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const invite = await groupService.revokeInvite(req.auth.userId, req.params.code ?? '');
  res.json({ data: { invite } });
}

export async function previewInvite(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const preview = await groupService.previewInvite(req.auth.userId, req.params.code ?? '');
  res.json({ data: { preview } });
}

export async function joinInvite(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const conversation = await groupService.joinInvite(req.auth.userId, req.params.code ?? '');
  res.json({ data: { conversation } });
}

export async function leave(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const result = await groupService.leave(req.auth.userId, req.params.id ?? '');
  res.json({ data: result });
}

export async function mute(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = muteConversationSchema.parse(req.body ?? {});
  const conversation = await groupService.mute(req.auth.userId, req.params.id ?? '', input);
  res.json({ data: { conversation } });
}
