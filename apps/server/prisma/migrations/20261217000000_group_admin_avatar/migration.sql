-- Durable group photo: a conversation points at an uploaded image attachment.
ALTER TABLE "conversations" ADD COLUMN "avatarAttachmentId" TEXT;

CREATE UNIQUE INDEX "conversations_avatarAttachmentId_key" ON "conversations"("avatarAttachmentId");

ALTER TABLE "conversations" ADD CONSTRAINT "conversations_avatarAttachmentId_fkey" FOREIGN KEY ("avatarAttachmentId") REFERENCES "attachments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
