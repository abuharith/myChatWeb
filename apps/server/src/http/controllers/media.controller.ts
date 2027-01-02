import type { Request, Response } from 'express';
import type { Readable } from 'node:stream';
import { unauthorized } from '../../lib/errors';
import { getObject } from '../../lib/storage';
import * as mediaService from '../../services/media.service';
import { resolvePreviewImage } from '../../services/link-preview.service';

export async function presign(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const data = await mediaService.presignUpload(req.auth.userId, req.body);
  res.status(201).json({ data });
}

export async function complete(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const data = await mediaService.completeUpload(req.auth.userId, req.params.id ?? '', req.body);
  res.json({ data });
}

export async function refreshUrls(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const data = await mediaService.refreshAttachmentUrls(
    req.auth.userId,
    req.params.id ?? '',
  );
  res.json({ data });
}

export async function conversationMedia(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const page = await mediaService.listConversationMedia(
    req.auth.userId,
    req.params.id ?? '',
    { kind: req.query.kind, cursor: req.query.cursor, limit: req.query.limit },
  );
  res.json({ data: page });
}

export async function gallery(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const page = await mediaService.listGalleryMedia(req.auth.userId, {
    kind: req.query.kind,
    cursor: req.query.cursor,
    limit: req.query.limit,
    q: req.query.q,
  });
  res.json({ data: page });
}

export async function viewOnce(req: Request, res: Response) {
  if (!req.auth) throw unauthorized();
  const data = await mediaService.openViewOnce(req.auth.userId, req.params.id ?? '');
  res.json({ data });
}

/** Streams a copied link preview image with a signed, time-limited token. */
export async function previewImage(req: Request, res: Response) {
  const preview = await resolvePreviewImage(
    req.params.id ?? '',
    typeof req.query.token === 'string' ? req.query.token : undefined,
  );
  const object = await getObject(preview.key);
  res.setHeader('Content-Type', preview.mimeType);
  res.setHeader('Cache-Control', 'private, max-age=300');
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

/**
 * Streams private media through the API with a signed, time-limited token.
 * Range requests are forwarded so audio/video can seek.
 */
export async function stream(req: Request, res: Response) {
  const media = await mediaService.resolveMedia(
    req.params.id ?? '',
    req.query.variant,
    typeof req.query.token === 'string' ? req.query.token : undefined,
  );

  const range = typeof req.headers.range === 'string' ? req.headers.range : undefined;
  const object = await getObject(media.key, range);

  res.setHeader('Content-Type', media.mimeType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', media.viewOnce ? 'private, no-store' : 'private, max-age=300');
  // A file is always a download; photos, audio and video may show inline.
  // The file name is generated from the server extension, never the client's.
  const extension =
    (media.key.split('.').pop() ?? 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) ||
    'bin';
  const disposition = media.kind === 'FILE' ? 'attachment' : 'inline';
  res.setHeader(
    'Content-Disposition',
    `${disposition}; filename="voidlink-${media.kind.toLowerCase()}.${extension}"`,
  );
  // Media never runs as a document, even if a legacy row has a markup type.
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (object.ContentLength !== undefined) {
    res.setHeader('Content-Length', String(object.ContentLength));
  }
  if (object.ContentRange) {
    res.status(206);
    res.setHeader('Content-Range', object.ContentRange);
  }

  const body = object.Body as Readable;
  body.on('error', () => res.destroy());
  body.pipe(res);
}

