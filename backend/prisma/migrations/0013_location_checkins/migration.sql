-- Optional "from time to time" location notifications for the family. Off (NULL) until a guardian chooses a frequency.
ALTER TABLE "child_profiles" ADD COLUMN "location_checkin_minutes" INTEGER;
ALTER TABLE "child_profiles" ADD COLUMN "location_checkin_from" INTEGER NOT NULL DEFAULT 420;
ALTER TABLE "child_profiles" ADD COLUMN "location_checkin_to" INTEGER NOT NULL DEFAULT 1260;
ALTER TABLE "child_profiles" ADD COLUMN "location_checkin_last_at" TIMESTAMPTZ(6);
