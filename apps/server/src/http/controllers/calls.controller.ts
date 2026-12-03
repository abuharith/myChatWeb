import type { Request, Response } from 'express';
import {
  callHistoryQuerySchema,
  callParamsSchema,
  createCallSchema,
} from '@voidlink/shared';
import { unauthorized } from '../../lib/errors';
import * as callService from '../../services/call.service';

export async function create(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const input = createCallSchema.parse(req.body);
  const call = await callService.create(req.auth.userId, input);
  res.status(201).json({ data: { call } });
}

export async function list(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const query = callHistoryQuerySchema.parse(req.query);
  const page = await callService.history(req.auth.userId, query);
  res.json({ data: page });
}

export async function active(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const { id } = callParamsSchema.parse(req.params);
  const call = await callService.activeForConversation(req.auth.userId, id);
  res.json({ data: { call } });
}

export async function get(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const { id } = callParamsSchema.parse(req.params);
  const result = await callService.get(req.auth.userId, id);
  res.json({ data: result });
}

export async function token(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const { id } = callParamsSchema.parse(req.params);
  const result = await callService.issueToken(req.auth.userId, id);
  res.json({ data: result });
}

export async function end(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const { id } = callParamsSchema.parse(req.params);
  const call = await callService.end(req.auth.userId, id);
  res.json({ data: { call } });
}

export async function leave(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const { id } = callParamsSchema.parse(req.params);
  const call = await callService.leave(req.auth.userId, id);
  res.json({ data: { call } });
}
