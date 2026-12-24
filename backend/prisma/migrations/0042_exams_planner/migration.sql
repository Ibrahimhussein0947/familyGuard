CREATE TABLE "learn_exams" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "child_id" UUID NOT NULL REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "subject" VARCHAR(10) NOT NULL,
  "topic" VARCHAR(80),
  "difficulty" VARCHAR(6),
  "questions" JSONB NOT NULL,
  "results" JSONB,
  "score" INTEGER,
  "out_of" INTEGER,
  "late" BOOLEAN NOT NULL DEFAULT false,
  "ends_at" TIMESTAMPTZ(6) NOT NULL,
  "submitted_at" TIMESTAMPTZ(6),
  "day" DATE NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "learn_exams_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "learn_exams_child_id_day_idx" ON "learn_exams"("child_id", "day");
CREATE TABLE "study_plans" (
  "child_id" UUID NOT NULL REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "minutes_per_day" SMALLINT NOT NULL,
  "exams" JSONB NOT NULL,
  CONSTRAINT "study_plans_pkey" PRIMARY KEY ("child_id")
);
CREATE TABLE "learn_badges" (
  "child_id" UUID NOT NULL REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "code" VARCHAR(20) NOT NULL,
  "earned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "learn_badges_pkey" PRIMARY KEY ("child_id", "code")
);
