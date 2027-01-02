import { Router } from 'express';
import rateLimit, { type Store } from 'express-rate-limit';
import { RATE_LIMITS } from '@voidlink/shared';
import { isTest } from '../config/env';
import { asyncHandler } from './async-handler';
import { unauthorized } from '../lib/errors';
import { createRateLimitStore } from '../lib/rate-limit-store';
import { authGuard, requireRole } from './middleware/auth';
import { validateBody } from './middleware/validate';
import {
  addContactSchema,
  blockUserSchema,
  createSignupInviteSchema,
  createStorySchema,
  loginSchema,
  pushSubscribeSchema,
  pushUnsubscribeSchema,
  pushZonePatchSchema,
  pushZoneReportSchema,
  reportUserSchema,
  updateContactSchema,
  registerSchema,
  resetPasswordSchema,
  updateProfileSchema,
  updateSettingsSchema,
} from '@voidlink/shared';
import * as authController from './controllers/auth.controller';
import * as usersController from './controllers/users.controller';
import * as conversationController from './controllers/conversations.controller';
import * as groupsController from './controllers/groups.controller';
import * as mediaController from './controllers/media.controller';
import * as callsController from './controllers/calls.controller';
import * as messagesController from './controllers/messages.controller';
import * as notificationsController from './controllers/notifications.controller';
import * as pushController from './controllers/push.controller';
import * as contactsController from './controllers/contacts.controller';
import * as settingsController from './controllers/settings.controller';
import * as storiesController from './controllers/stories.controller';
import * as adminController from './controllers/admin.controller';
import * as exportController from './controllers/export.controller';
import { get as getConversation } from '../services/conversation.service';

type StoreFactory = (namespace: string) => Store | undefined;

/**
 * Uploads and calls share the Redis store search uses, so their buckets also
 * survive a restart and count across instances. Each limiter has its own
 * namespace, so they do not spend each other's budget. `storeFactory` is a test
 * seam, so a test can watch the keys without a live Redis.
 */
export function createLimiters(storeFactory: StoreFactory = createRateLimitStore) {
  const uploads = rateLimit({
    windowMs: 60_000,
  limit: 40,
  standardHeaders: 'draft-7',
    legacyHeaders: false,
    store: storeFactory('uploads'),
    message: { error: { code: 'RATE_LIMITED', message: 'Too many uploads, wait a minute' } },
  });

  const calls = rateLimit({
    windowMs: 60_000,
    limit: RATE_LIMITS.calls,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store: storeFactory('calls'),
    // authGuard runs first, so every key is a signed-in user.
    keyGenerator: (req) => req.auth?.userId ?? 'anonymous',
    message: { error: { code: 'RATE_LIMITED', message: 'Too many calls, wait a minute' } },
  });

  // Search runs a ranked full-text scan, so it is the most expensive read in the
  // API. Bucket it per account: one user cannot use up another user's budget.
  // With REDIS_URL the buckets are shared, so every instance sees one count and
  // a restart does not hand out a fresh 30.
  const search = rateLimit({
    windowMs: 60_000,
    limit: RATE_LIMITS.messages,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store: storeFactory('search'),
    // authGuard runs first, so every key is a signed-in user.
    keyGenerator: (req) => req.auth?.userId ?? 'anonymous',
    message: { error: { code: 'RATE_LIMITED', message: 'Too many searches, wait a minute' } },
  });

  // Session routes are cheap but still reachable without a valid access token
  // (refresh) or with a stale one, so each client gets a steady budget.
  const session = rateLimit({
    windowMs: 60_000,
    limit: RATE_LIMITS.session,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store: storeFactory('session'),
    message: { error: { code: 'RATE_LIMITED', message: 'Too many requests, wait a minute' } },
  });

  // Every admin and recovery-code action counts against the signed-in admin,
  // so one admin token cannot loop account recovery or moderation calls.
  const admin = rateLimit({
    windowMs: 60_000,
    limit: RATE_LIMITS.admin,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store: storeFactory('admin'),
    // authGuard and requireRole run first, so every key is a signed-in admin.
    keyGenerator: (req) => req.auth?.userId ?? 'anonymous',
    message: { error: { code: 'RATE_LIMITED', message: 'Too many admin actions, wait a minute' } },
  });

  // Guessing an invite code is limited per IP even when the rest of the auth
  // limit is off (test server). Only a sign-up that carries a code counts.
  const inviteAttempts = rateLimit({
    windowMs: 60_000,
    limit: RATE_LIMITS.inviteAttempts,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store: storeFactory('invite-attempts'),
    skip: (req) => req.app.locals.inviteOnly !== true || !req.body?.inviteCode,
    message: {
      error: { code: 'RATE_LIMITED', message: 'Too many invite code attempts, wait a minute' },
    },
  });

  const auth = rateLimit({
    windowMs: 60_000,
    limit: RATE_LIMITS.auth,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store: storeFactory('auth'),
    // The browser suite registers and signs in several accounts from one IP, so
    // the per-IP sign-in limit is off while the server runs as a test server.
    skip: () => isTest,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts, wait a minute' } },
  });

  // Data export (WP-F F6) is heavy, so it is limited per account per hour.
  const exports = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: RATE_LIMITS.export,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    store: storeFactory('exports'),
    // authGuard runs first, so every key is a signed-in user.
    keyGenerator: (req) => req.auth?.userId ?? 'anonymous',
    message: { error: { code: 'RATE_LIMITED', message: 'Too many data exports, try again later' } },
  });

  return { uploads, calls, search, session, admin, auth, inviteAttempts, exports };
}

const {
  uploads: uploadLimiter,
  calls: callLimiter,
  search: searchLimiter,
  session: sessionLimiter,
  admin: adminLimiter,
  auth: authLimiter,
  inviteAttempts: inviteAttemptLimiter,
  exports: exportLimiter,
} = createLimiters();

export function buildRouter(): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({ data: { status: 'ok', time: new Date().toISOString() } });
  });

  router.post(
    '/auth/register',
    authLimiter,
    inviteAttemptLimiter,
    validateBody(registerSchema),
    asyncHandler(authController.register),
  );
  router.post('/auth/login', authLimiter, validateBody(loginSchema), asyncHandler(authController.login));
  router.post(
    '/auth/reset-password',
    authLimiter,
    validateBody(resetPasswordSchema),
    asyncHandler(authController.resetPassword),
  );
  router.post('/auth/refresh', sessionLimiter, asyncHandler(authController.refresh));
  router.post('/auth/logout', sessionLimiter, asyncHandler(authController.logout));
  router.get('/auth/me', authGuard, sessionLimiter, asyncHandler(authController.me));

  router.get('/users/search', authGuard, asyncHandler(usersController.search));

  router.get('/contacts', authGuard, asyncHandler(contactsController.list));
  router.get('/contacts/blocked', authGuard, asyncHandler(contactsController.blocked));
  router.get('/contacts/reports', authGuard, asyncHandler(contactsController.reports));
  router.post(
    '/contacts',
    authGuard,
    validateBody(addContactSchema),
    asyncHandler(contactsController.add),
  );
  router.patch(
    '/contacts/:userId',
    authGuard,
    validateBody(updateContactSchema),
    asyncHandler(contactsController.update),
  );
  router.delete('/contacts/:userId', authGuard, asyncHandler(contactsController.remove));
  router.post(
    '/contacts/blocks',
    authGuard,
    validateBody(blockUserSchema),
    asyncHandler(contactsController.block),
  );
  router.delete('/contacts/blocks/:userId', authGuard, asyncHandler(contactsController.unblock));
  router.post(
    '/contacts/reports',
    authGuard,
    validateBody(reportUserSchema),
    asyncHandler(contactsController.report),
  );

  router.get('/users/me/settings', authGuard, asyncHandler(settingsController.get));
  router.patch(
    '/users/me/settings',
    authGuard,
    validateBody(updateSettingsSchema),
    asyncHandler(settingsController.update),
  );
  router.patch(
    '/users/me',
    authGuard,
    validateBody(updateProfileSchema),
    asyncHandler(settingsController.updateProfile),
  );
  router.get('/users/me/sessions', authGuard, asyncHandler(settingsController.sessions));
  router.delete(
    '/users/me/sessions',
    authGuard,
    asyncHandler(settingsController.revokeAllSessions),
  );
  router.delete(
    '/users/me/sessions/:id',
    authGuard,
    asyncHandler(settingsController.revokeSession),
  );
  // Data export (WP-F F6): one zip per request, link valid for one hour.
  router.post(
    '/users/me/export',
    authGuard,
    exportLimiter,
    asyncHandler(exportController.create),
  );
  router.get('/exports/:userId', asyncHandler(exportController.download));

  router.post(
    '/uploads/presign',
    authGuard,
    uploadLimiter,
    asyncHandler(mediaController.presign),
  );
  router.post(
    '/uploads/:id/complete',
    authGuard,
    uploadLimiter,
    asyncHandler(mediaController.complete),
  );
  router.get('/attachments/:id/url', authGuard, asyncHandler(mediaController.refreshUrls));
  router.post('/attachments/:id/view', authGuard, asyncHandler(mediaController.viewOnce));
  // The gallery needs a session; it sits before the token-signed stream route so
  // `/media/gallery` is never read as an attachment id.
  router.get('/media/gallery', authGuard, asyncHandler(mediaController.gallery));
  // Token-signed delivery so <img>/<video> can load private objects without a header.
  router.get('/media/:id', asyncHandler(mediaController.stream));
  // Copied link preview images are fetched once by the server and served from here.
  router.get('/link-previews/:id/image', asyncHandler(mediaController.previewImage));

  router.get('/stories', authGuard, asyncHandler(storiesController.feed));
  router.post(
    '/stories',
    authGuard,
    validateBody(createStorySchema),
    asyncHandler(storiesController.create),
  );
  router.post('/stories/:id/view', authGuard, asyncHandler(storiesController.view));
  router.get('/stories/:id/views', authGuard, asyncHandler(storiesController.views));

  router.get('/conversations', authGuard, asyncHandler(conversationController.list));
  router.post('/conversations', authGuard, asyncHandler(conversationController.create));
  router.post('/conversations/saved', authGuard, asyncHandler(conversationController.openSaved));
  router.get(
    '/conversations/:id',
    authGuard,
    asyncHandler(async (req, res) => {
      if (!req.auth) throw unauthorized();
      const conversation = await getConversation(req.params.id ?? '', req.auth.userId);
      res.json({ data: { conversation } });
    }),
  );
  router.patch('/conversations/:id', authGuard, asyncHandler(groupsController.updateInfo));
  router.post('/conversations/:id/members', authGuard, asyncHandler(groupsController.addMember));
  router.delete(
    '/conversations/:id/members/:userId',
    authGuard,
    asyncHandler(groupsController.removeMember),
  );
  router.patch(
    '/conversations/:id/members/:userId',
    authGuard,
    asyncHandler(groupsController.setMemberRole),
  );
  router.post('/conversations/:id/invites', authGuard, asyncHandler(groupsController.createInvite));
  router.get('/conversations/:id/invites', authGuard, asyncHandler(groupsController.listInvites));
  router.delete(
    '/conversations/invites/:code',
    authGuard,
    asyncHandler(groupsController.revokeInvite),
  );
  router.post('/conversations/:id/leave', authGuard, asyncHandler(groupsController.leave));
  router.patch('/conversations/:id/mute', authGuard, asyncHandler(groupsController.mute));
  router.post('/conversations/:id/unread', authGuard, asyncHandler(conversationController.setUnread));
  router.post('/conversations/:id/pin', authGuard, asyncHandler(conversationController.setPinned));
  router.post(
    '/conversations/:id/archive',
    authGuard,
    asyncHandler(conversationController.setArchived),
  );
  router.get('/invites/:code', authGuard, asyncHandler(groupsController.previewInvite));
  router.post('/invites/:code/join', authGuard, asyncHandler(groupsController.joinInvite));
  router.get('/conversations/:id/messages', authGuard, asyncHandler(conversationController.messages));
  router.post('/conversations/:id/messages', authGuard, asyncHandler(conversationController.sendMessage));
  router.get('/conversations/:id/pinned', authGuard, asyncHandler(messagesController.listPinned));
  router.get(
    '/conversations/:id/media',
    authGuard,
    asyncHandler(mediaController.conversationMedia),
  );
  router.get('/messages/search', authGuard, searchLimiter, asyncHandler(messagesController.search));
  router.get('/messages/starred', authGuard, asyncHandler(messagesController.listStarred));
  router.post('/messages/:id/forward', authGuard, asyncHandler(messagesController.forwardMessage));
  router.post('/messages/:id/pin', authGuard, asyncHandler(messagesController.pinMessage));
  router.post('/messages/:id/star', authGuard, asyncHandler(messagesController.starMessage));
  router.delete(
    '/messages/:id/link-preview',
    authGuard,
    asyncHandler(messagesController.removeLinkPreview),
  );
  router.patch('/messages/:id', authGuard, asyncHandler(messagesController.editMessage));
  router.delete('/messages/:id', authGuard, asyncHandler(conversationController.deleteMessage));
  router.post('/messages/:id/restore', authGuard, asyncHandler(messagesController.restoreMessage));
  router.get('/messages/:id/reveal', authGuard, asyncHandler(messagesController.revealMessage));
  router.post('/messages/:id/reactions', authGuard, asyncHandler(messagesController.addReaction));
  router.delete(
    '/messages/:id/reactions/:emoji',
    authGuard,
    asyncHandler(messagesController.removeReaction),
  );
  router.post('/conversations/:id/read', authGuard, asyncHandler(conversationController.markRead));

  // Only creating a call is rate-limited; polling history is not.
  router.get('/calls', authGuard, asyncHandler(callsController.list));
  router.post('/calls', authGuard, callLimiter, asyncHandler(callsController.create));
  router.get('/calls/:id', authGuard, asyncHandler(callsController.get));
  router.post('/calls/:id/token', authGuard, asyncHandler(callsController.token));
  router.post('/calls/:id/end', authGuard, asyncHandler(callsController.end));
  router.post(
    '/calls/:id/participants/leave',
    authGuard,
    asyncHandler(callsController.leave),
  );

  router.get('/notifications', authGuard, asyncHandler(notificationsController.list));
  router.post('/notifications/read', authGuard, asyncHandler(notificationsController.markRead));

  // Web Push. The key route is public: the client asks for it before a
  // subscription exists, and it carries no secret beyond the public key.
  router.get('/push/key', asyncHandler(pushController.key));
  router.get('/push/subscriptions', authGuard, asyncHandler(pushController.list));
  router.post(
    '/push/subscribe',
    authGuard,
    validateBody(pushSubscribeSchema),
    asyncHandler(pushController.subscribe),
  );
  router.delete(
    '/push/subscribe',
    authGuard,
    validateBody(pushUnsubscribeSchema),
    asyncHandler(pushController.unsubscribe),
  );
  router.post('/push/test', authGuard, asyncHandler(pushController.test));
  // A service worker that a push woke has no session, so the token in the
  // payload names the one subscription it may move.
  router.post(
    '/push/zone',
    validateBody(pushZoneReportSchema),
    asyncHandler(pushController.reportZone),
  );
  // An open app says the same thing with its session and its own endpoint.
  router.patch(
    '/push/zone',
    authGuard,
    validateBody(pushZonePatchSchema),
    asyncHandler(pushController.patchZone),
  );

  // Moderation. Every route needs an admin; a lower role gets 403.
  router.get(
    '/admin/reports',
    authGuard,
    requireRole('ADMIN'),
    asyncHandler(adminController.reports),
  );
  router.post(
    '/admin/reports/:id/dismiss',
    authGuard,
    requireRole('ADMIN'),
    adminLimiter,
    asyncHandler(adminController.dismiss),
  );
  router.post(
    '/admin/reports/:id/warn',
    authGuard,
    requireRole('ADMIN'),
    adminLimiter,
    asyncHandler(adminController.warn),
  );
  router.post(
    '/admin/reports/:id/ban',
    authGuard,
    requireRole('ADMIN'),
    adminLimiter,
    asyncHandler(adminController.ban),
  );
  router.post(
    '/admin/users/:username/recovery-code',
    authGuard,
    requireRole('ADMIN'),
    adminLimiter,
    asyncHandler(adminController.newRecoveryCode),
  );
  router.get(
    '/admin/users/:username',
    authGuard,
    requireRole('ADMIN'),
    adminLimiter,
    asyncHandler(adminController.user),
  );
  router.get(
    '/admin/signup-invites',
    authGuard,
    requireRole('ADMIN'),
    asyncHandler(adminController.signupInvites),
  );
  router.post(
    '/admin/signup-invites',
    authGuard,
    requireRole('ADMIN'),
    adminLimiter,
    validateBody(createSignupInviteSchema),
    asyncHandler(adminController.createSignupInvite),
  );
  router.post(
    '/admin/signup-invites/:id/revoke',
    authGuard,
    requireRole('ADMIN'),
    adminLimiter,
    asyncHandler(adminController.revokeSignupInvite),
  );
  router.get(
    '/admin/stats',
    authGuard,
    requireRole('ADMIN'),
    adminLimiter,
    asyncHandler(adminController.stats),
  );
  router.get(
    '/admin/health',
    authGuard,
    requireRole('ADMIN'),
    adminLimiter,
    asyncHandler(adminController.health),
  );
  // Storage tools (WP-F F5). The cleanup preview is read-only; the cleanup
  // route deletes old media only when the body carries `confirm: true`.
  router.get(
    '/admin/storage',
    authGuard,
    requireRole('ADMIN'),
    adminLimiter,
    asyncHandler(adminController.storage),
  );
  router.post(
    '/admin/storage/cleanup/preview',
    authGuard,
    requireRole('ADMIN'),
    adminLimiter,
    asyncHandler(adminController.previewOldMedia),
  );
  router.post(
    '/admin/storage/cleanup',
    authGuard,
    requireRole('ADMIN'),
    adminLimiter,
    asyncHandler(adminController.deleteOldMedia),
  );

  return router;
}
