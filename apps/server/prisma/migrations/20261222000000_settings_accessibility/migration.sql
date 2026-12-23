-- VoidLink WP8: High contrast and Larger text live on the account, so both
-- switches follow the person to every device like the other appearance flags.

ALTER TABLE "user_settings" ADD COLUMN "highContrast" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "user_settings" ADD COLUMN "largerText" BOOLEAN NOT NULL DEFAULT false;
