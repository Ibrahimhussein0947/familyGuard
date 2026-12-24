ALTER TYPE "UserRole" ADD VALUE 'EDUCATION_ADMIN';
ALTER TYPE "UserRole" ADD VALUE 'CONTENT_REVIEWER';
ALTER TABLE "learning_passages" ADD COLUMN "chapter" VARCHAR(80), ADD COLUMN "objective" VARCHAR(200);
CREATE TABLE "learning_questions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "grade" SMALLINT NOT NULL,
  "subject" VARCHAR(10) NOT NULL,
  "topic" VARCHAR(80) NOT NULL,
  "chapter" VARCHAR(80),
  "objective" VARCHAR(200),
  "language" VARCHAR(2) NOT NULL DEFAULT 'en',
  "difficulty" VARCHAR(6) NOT NULL,
  "type" VARCHAR(16) NOT NULL,
  "text" TEXT NOT NULL,
  "options" TEXT[],
  "answer_index" INTEGER,
  "answer_text" TEXT,
  "explanation" TEXT NOT NULL,
  "source" VARCHAR(200),
  "status" VARCHAR(10) NOT NULL DEFAULT 'DRAFT',
  "created_by" UUID NOT NULL,
  "reviewed_by" UUID,
  "reviewed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "learning_questions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "learning_questions_status_grade_subject_topic_idx" ON "learning_questions"("status", "grade", "subject", "topic");
CREATE TABLE "learning_reports" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "child_id" UUID NOT NULL REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "grade" SMALLINT NOT NULL,
  "subject" VARCHAR(10) NOT NULL,
  "question" TEXT NOT NULL,
  "answer" TEXT NOT NULL,
  "status" VARCHAR(10) NOT NULL DEFAULT 'OPEN',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "learning_reports_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "learning_reports_status_created_at_idx" ON "learning_reports"("status", "created_at");
