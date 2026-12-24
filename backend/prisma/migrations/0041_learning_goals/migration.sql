ALTER TABLE "child_profiles" ADD COLUMN "learn_cheer" VARCHAR(120);
CREATE TABLE "learn_goals" (
  "child_id" UUID NOT NULL REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "subject" VARCHAR(10) NOT NULL,
  "sets_per_week" SMALLINT NOT NULL,
  "agreed_at" TIMESTAMPTZ(6),
  CONSTRAINT "learn_goals_pkey" PRIMARY KEY ("child_id", "subject")
);
