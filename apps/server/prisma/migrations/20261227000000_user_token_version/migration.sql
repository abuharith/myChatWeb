-- Per-user token version: bans, password resets and sign-out-all-devices bump
-- this value so access tokens and sockets issued before the change stop at once.
ALTER TABLE "users" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0;
