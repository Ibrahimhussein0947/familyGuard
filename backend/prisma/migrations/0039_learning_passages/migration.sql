CREATE TABLE "learning_passages" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "country" VARCHAR(60) NOT NULL,
  "curriculum" VARCHAR(120) NOT NULL,
  "grade" SMALLINT NOT NULL,
  "subject" VARCHAR(10) NOT NULL,
  "topic" VARCHAR(80) NOT NULL,
  "source" VARCHAR(160) NOT NULL,
  "page" VARCHAR(20),
  "text" TEXT NOT NULL,
  "text_hash" CHAR(64) NOT NULL,
  "status" VARCHAR(10) NOT NULL DEFAULT 'DRAFT',
  "created_by" UUID NOT NULL,
  "reviewed_by" UUID,
  "reviewed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "learning_passages_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "learning_passages_grade_subject_text_hash_key" ON "learning_passages"("grade", "subject", "text_hash");
CREATE INDEX "learning_passages_status_grade_subject_idx" ON "learning_passages"("status", "grade", "subject");
