-- A parent's own switch and daily time for the Brain Garden games.
ALTER TABLE "child_profiles" ADD COLUMN "games_enabled" BOOLEAN NOT NULL DEFAULT true, ADD COLUMN "games_minutes" INTEGER NOT NULL DEFAULT 15;
