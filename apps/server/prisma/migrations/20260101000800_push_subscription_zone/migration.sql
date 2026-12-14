-- VoidLink: quiet hours follow each device's own clock
--
-- One shared account zone let the last device to sync move every other device's
-- window: a laptop left in Berlin moved a phone in Tokyo. Each push
-- subscription now keeps the zone that device reported. A subscription with no
-- zone still reads the window on the account zone, which stays the fallback.

ALTER TABLE "push_subscriptions" ADD COLUMN "timeZone" TEXT;
