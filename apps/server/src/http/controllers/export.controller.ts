import type { Request, Response } from 'express';
import type { Readable } from 'node:stream';
import { notFound, unauthorized } from '../../lib/errors';
import { getObject } from '../../lib/storage';
import * as exportService from '../../services/export.service';

/** Builds a fresh zip for the signed-in account and answers a 1-hour link. */
export async function create(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  res.status(201).json({ data: await exportService.requestExport(req.auth.userId) });
}

/** Streams the zip through the API with a signed, time-limited token. */
export async function download(req: Request, res: Response) {
  const resolved = exportService.resolveExport(
    req.params.userId ?? '',
    typeof req.query.token === 'string' ? req.query.token : undefined,
  );
  let object: Awaited<ReturnType<typeof getObject>>;
  try {
    object = await getObject(resolved.key);
  } catch {
    throw notFound('This export is no longer available. Make a new export.');
  }

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${resolved.fileName}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (object.ContentLength !== undefined) {
    res.setHeader('Content-Length', String(object.ContentLength));
  }
  const body = object.Body as Readable;
  body.on('error', () => res.destroy());
  body.pipe(res);
}
