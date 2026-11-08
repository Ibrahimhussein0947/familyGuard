-- 0009: "Pause now". A guardian can pause a child's phone for a bounded time (5 min to 8 h).
-- The end time is part of the signed policy, so the phone enforces it even offline and lifts it by itself
-- when the time passes: a lost "resume" command can never leave a child locked out.

ALTER TYPE "CommandType" ADD VALUE 'UPDATE_PAUSE';

ALTER TABLE "child_profiles" ADD COLUMN "paused_until" TIMESTAMPTZ(6);
