-- VoidLink: quiet hours follow the account's own clock
--
-- No account stored a time zone, so dndStartsAt/dndEndsAt had to be read in
-- UTC. The Settings quiet-hours control now sends the device IANA zone with the
-- window, and delivery reads the window on that clock.

ALTER TABLE "user_settings" ADD COLUMN "timeZone" TEXT;
