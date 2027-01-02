-- WP-F F4: safe link previews. Additive only, except that link_previews.url is
-- no longer unique (the same link may be sent in many messages). Existing
-- link_previews rows, if any, are kept; no other table changes.
DROP INDEX IF EXISTS "link_previews_url_key";
ALTER TABLE "link_previews" ADD COLUMN "imageMime" VARCHAR(40);
ALTER TABLE "link_previews" ADD COLUMN "removedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "link_previews_messageId_url_key" ON "link_previews"("messageId", "url");
CREATE INDEX "link_previews_url_idx" ON "link_previews"("url");

CREATE TABLE "link_preview_cache" (
    "url" VARCHAR(2048) NOT NULL,
    "title" VARCHAR(300),
    "description" VARCHAR(600),
    "siteName" VARCHAR(120),
    "imageKey" TEXT,
    "imageMime" VARCHAR(40),
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "failedAt" TIMESTAMP(3),

    CONSTRAINT "link_preview_cache_pkey" PRIMARY KEY ("url")
);
