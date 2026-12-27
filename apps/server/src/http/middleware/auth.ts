import type { NextFunction, Request, Response } from 'express';
import { forbidden, unauthorized } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { verifyAccessToken } from '../../lib/tokens';

/**
 * Checks the signed token and the account behind it on every request. Reading
 * the account keeps bans, password resets and sign-out-all-devices immediate:
 * a token from before the change no longer matches the account token version.
 */
export async function authGuard(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    next(unauthorized());
    return;
  }

  try {
    const claims = verifyAccessToken(header.slice(7));
    const user = await prisma.user.findUnique({
      where: { id: claims.sub },
      select: { id: true, bannedAt: true, deletedAt: true, tokenVersion: true },
    });
    if (!user || user.deletedAt) {
      next(unauthorized('Session ended, please sign in again'));
      return;
    }
    if (user.bannedAt) {
      next(forbidden('This account is suspended'));
      return;
    }
    if (user.tokenVersion !== claims.tv) {
      next(unauthorized('Session ended, please sign in again'));
      return;
    }
    req.auth = { userId: user.id, role: claims.role };
    next();
  } catch (error) {
    next(error);
  }
}

export function requireRole(role: 'MODERATOR' | 'ADMIN') {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) return next(unauthorized());
    const hierarchy = { USER: 0, MODERATOR: 1, ADMIN: 2 } as const;
    const current = hierarchy[req.auth.role as keyof typeof hierarchy] ?? 0;
    if (current < hierarchy[role]) return next(forbidden('Insufficient permissions'));
    next();
  };
}
