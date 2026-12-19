-- Quiet hours: phone alerts are held back (but still listed in the app) except urgent ones.
ALTER TABLE "users" ADD COLUMN "quiet_from_minute" INTEGER;
ALTER TABLE "users" ADD COLUMN "quiet_to_minute" INTEGER;
