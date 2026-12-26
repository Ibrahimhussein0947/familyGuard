-- A child no longer has to ask before learning: the Learn button is on unless a parent turns it off.
-- Photos and documents (uploads_enabled) still need the parent's consent.
ALTER TABLE "child_profiles" ALTER COLUMN "learn_enabled" SET DEFAULT true;
UPDATE "child_profiles" SET "learn_enabled" = true;
