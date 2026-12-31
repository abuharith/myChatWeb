-- WP-F F1: invite-only sign-up. Admins create codes with a use limit and an
-- expiry; a new account needs a valid code while an admin exists. Additive only.

-- CreateTable
CREATE TABLE "signup_invites" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "createdById" TEXT NOT NULL,
    "maxUses" INTEGER NOT NULL DEFAULT 1,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "signup_invites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "signup_invites_code_key" ON "signup_invites"("code");

-- CreateIndex
CREATE INDEX "signup_invites_createdAt_idx" ON "signup_invites"("createdAt" DESC);

-- AddForeignKey
ALTER TABLE "signup_invites" ADD CONSTRAINT "signup_invites_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
