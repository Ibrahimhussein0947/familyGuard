-- A child's learning goal with a date.
CREATE TABLE "learn_targets" (
  "child_id" UUID NOT NULL,
  "grade" SMALLINT NOT NULL,
  "subject" VARCHAR(40) NOT NULL,
  "topic" VARCHAR(80) NOT NULL,
  "by" DATE NOT NULL,
  "since" DATE NOT NULL,
  CONSTRAINT "learn_targets_pkey" PRIMARY KEY ("child_id"),
  CONSTRAINT "learn_targets_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
