ALTER TABLE "child_profiles" ADD COLUMN "grade" SMALLINT, ADD COLUMN "learn_enabled" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "learn_sets" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "child_id" UUID NOT NULL REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "kind" VARCHAR(10) NOT NULL,
  "subject" VARCHAR(10) NOT NULL,
  "topic" VARCHAR(80) NOT NULL,
  "answers" INTEGER[],
  "notes" TEXT[],
  "correct" INTEGER,
  "rewarded" BOOLEAN NOT NULL DEFAULT false,
  "used_at" TIMESTAMPTZ(6),
  "day" DATE NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "learn_sets_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "learn_sets_child_id_day_idx" ON "learn_sets"("child_id", "day");
