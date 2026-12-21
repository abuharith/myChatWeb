-- Account recovery: a one-time recovery code (stored only as an Argon2id hash)
-- and the moderation log entry for a new code issued by an admin.
ALTER TABLE "users" ADD COLUMN "recoveryCodeHash" TEXT;
ALTER TYPE "ModerationActionType" ADD VALUE 'RESET_RECOVERY';
