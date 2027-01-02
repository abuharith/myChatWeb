-- WP-F F3: private per-account message stars. Additive only: one new table,
-- no existing row changes.

-- CreateTable
CREATE TABLE "message_stars" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_stars_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "message_stars_messageId_userId_key" ON "message_stars"("messageId", "userId");

-- CreateIndex
CREATE INDEX "message_stars_userId_createdAt_idx" ON "message_stars"("userId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "message_stars" ADD CONSTRAINT "message_stars_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_stars" ADD CONSTRAINT "message_stars_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
