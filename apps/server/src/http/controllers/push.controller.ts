import type { Request, Response } from 'express';
import type {
  PushSubscribeInput,
  PushUnsubscribeInput,
  PushZonePatchInput,
  PushZoneReportInput,
} from '@voidlink/shared';
import { unauthorized } from '../../lib/errors';
import * as pushService from '../../services/push.service';

export async function key(_req: Request, res: Response) {
  res.json({
    data: { enabled: pushService.isEnabled(), publicKey: pushService.publicKey() },
  });
}

export async function list(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.json({ data: { subscriptions: await pushService.list(req.auth.userId) } });
}

export async function subscribe(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const subscription = await pushService.subscribe(
    req.auth.userId,
    req.body as PushSubscribeInput,
  );
  res.status(201).json({ data: { subscription } });
}

export async function unsubscribe(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const body = req.body as PushUnsubscribeInput;
  const removed = await pushService.unsubscribe(req.auth.userId, body.endpoint);
  res.json({ data: { removed } });
}

export async function reportZone(req: Request, res: Response) {
  const updated = await pushService.reportTimeZone(req.body as PushZoneReportInput);
  res.json({ data: { updated } });
}

export async function patchZone(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const updated = await pushService.setDeviceTimeZone(
    req.auth.userId,
    req.body as PushZonePatchInput,
  );
  res.json({ data: { updated } });
}

export async function test(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const result = await pushService.sendToUser(
    req.auth.userId,
    {
      title: 'VoidLink',
      body: 'Push notifications reach this device.',
      url: '/',
      tag: 'voidlink-test',
    },
    // An explicit test is the user's own click, so a muted account may still try.
    { ignoreSettings: true },
  );
  res.json({ data: result });
}
