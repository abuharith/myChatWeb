import type { Request, Response } from 'express';
import type {
  AddContactInput,
  BlockUserInput,
  ReportUserInput,
  UpdateContactInput,
} from '@voidlink/shared';
import { unauthorized } from '../../lib/errors';
import * as contactsService from '../../services/contacts.service';

export async function list(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: { contacts: await contactsService.list(req.auth.userId) } });
}

export async function add(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const contact = await contactsService.add(req.auth.userId, req.body as AddContactInput);
  res.status(201).json({ data: { contact } });
}

export async function update(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const contact = await contactsService.update(
    req.auth.userId,
    req.params.userId ?? '',
    req.body as UpdateContactInput,
  );
  res.json({ data: { contact } });
}

export async function remove(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  await contactsService.remove(req.auth.userId, req.params.userId ?? '');
  res.json({ data: { removed: true } });
}

export async function blocked(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: { blocked: await contactsService.blocked(req.auth.userId) } });
}

export async function block(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const blocked = await contactsService.block(req.auth.userId, req.body as BlockUserInput);
  res.status(201).json({ data: { blocked } });
}

export async function unblock(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  await contactsService.unblock(req.auth.userId, req.params.userId ?? '');
  res.json({ data: { unblocked: true } });
}

export async function report(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const report = await contactsService.report(req.auth.userId, req.body as ReportUserInput);
  res.status(201).json({ data: { report } });
}

export async function reports(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: { reports: await contactsService.reports(req.auth.userId) } });
}
