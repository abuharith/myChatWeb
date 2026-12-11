import type { Request, Response } from 'express';
import type { CreateStoryInput } from '@voidlink/shared';
import { unauthorized } from '../../lib/errors';
import * as storyService from '../../services/story.service';

export async function create(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const data = await storyService.create(req.auth.userId, req.body as CreateStoryInput);
  res.status(201).json({ data });
}

export async function feed(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: await storyService.feed(req.auth.userId) });
}

export async function view(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: await storyService.markViewed(req.auth.userId, req.params.id ?? '') });
}

export async function views(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: await storyService.views(req.auth.userId, req.params.id ?? '') });
}
