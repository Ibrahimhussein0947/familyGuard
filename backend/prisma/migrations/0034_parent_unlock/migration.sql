-- "Unlock now": a parent pauses bedtime, school time and limits for a short while.
ALTER TABLE "child_profiles" ADD COLUMN "parent_unlock_until" TIMESTAMPTZ(6);
