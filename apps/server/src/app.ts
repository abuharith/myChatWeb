import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env, inviteOnly, isProduction } from './config/env';
import { buildRouter } from './http/routes';
import { errorHandler, notFoundHandler } from './http/middleware/error';

export interface AppOptions {
  /** Test seam: force the invite-only sign-up gate on or off. */
  inviteOnly?: boolean;
}

export function createApp(options: AppOptions = {}) {
  const app = express();
  app.locals.inviteOnly = options.inviteOnly ?? inviteOnly;

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      // JSON and media only: nothing in an API answer may load or frame content.
      // The web app sends its own CSP from nginx (docker/nginx.conf).
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'none'"],
          frameAncestors: ["'none'"],
          objectSrc: ["'none'"],
        },
      },
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'no-referrer' },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  // CORS answers only the configured app origin; no wildcard and no echo of
  // other origins, so a hostile page cannot read API answers with cookies.
  app.use(
    cors({
      origin: (origin, callback) => {
        // No Origin means same-origin or a non-browser client (curl, tests).
        callback(null, !origin || origin === env.WEB_ORIGIN);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  if (!isProduction) {
    app.use((req, _res, next) => {
      if (req.path !== '/v1/health') {
        import('./lib/logger').then(({ logger }) =>
          logger.debug('request', { method: req.method, path: req.path }),
        );
      }
      next();
    });
  }

  app.use('/v1', buildRouter());
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
