ALTER TABLE "learning_passages" ALTER COLUMN "subject" TYPE VARCHAR(40), ADD COLUMN "resource_id" UUID;
CREATE INDEX "learning_passages_resource_id_idx" ON "learning_passages"("resource_id");

ALTER TABLE "learning_questions" ALTER COLUMN "subject" TYPE VARCHAR(40),
  ADD COLUMN "live" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "resource_id" UUID,
  ADD COLUMN "number" VARCHAR(12),
  ADD COLUMN "origin" VARCHAR(12) NOT NULL DEFAULT 'TEACHER',
  ADD COLUMN "answer_status" VARCHAR(10) NOT NULL DEFAULT 'TEACHER',
  ADD COLUMN "kind" VARCHAR(12) NOT NULL DEFAULT 'STANDARD',
  ADD COLUMN "marks" SMALLINT,
  ADD COLUMN "exam_year" SMALLINT,
  ADD COLUMN "exam_type" VARCHAR(80),
  ADD COLUMN "has_figure" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "edited" BOOLEAN NOT NULL DEFAULT false;
-- questions the AI drafted earlier say so in their reference
UPDATE "learning_questions" SET "origin" = 'AI_GENERATED' WHERE "source" LIKE 'AI draft from %';
CREATE INDEX "learning_questions_resource_id_idx" ON "learning_questions"("resource_id");

ALTER TABLE "learn_exams" ALTER COLUMN "subject" TYPE VARCHAR(40), ADD COLUMN "resource_id" UUID, ADD COLUMN "mode" VARCHAR(8);

CREATE TABLE "edu_resources" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "group_id" UUID NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "title" VARCHAR(160) NOT NULL,
  "country" VARCHAR(60) NOT NULL,
  "curriculum" VARCHAR(120) NOT NULL,
  "level" VARCHAR(60),
  "grade" SMALLINT NOT NULL,
  "academic_year" VARCHAR(20),
  "institution" VARCHAR(120),
  "subject" VARCHAR(40) NOT NULL,
  "chapter" VARCHAR(80),
  "topic" VARCHAR(80),
  "exam_year" SMALLINT,
  "exam_type" VARCHAR(80),
  "duration_minutes" SMALLINT,
  "language" VARCHAR(2) NOT NULL DEFAULT 'en',
  "category" VARCHAR(30) NOT NULL,
  "publisher" VARCHAR(160),
  "publication_date" VARCHAR(10),
  "rights" VARCHAR(20) NOT NULL,
  "rights_note" VARCHAR(500),
  "training_allowed" BOOLEAN NOT NULL DEFAULT false,
  "status" VARCHAR(12) NOT NULL DEFAULT 'UPLOADED',
  "file_name" VARCHAR(200) NOT NULL,
  "mime" VARCHAR(100) NOT NULL,
  "size" INTEGER NOT NULL,
  "sha256" CHAR(64) NOT NULL,
  "pages" TEXT[],
  "text_hash" CHAR(64),
  "issues" TEXT[],
  "uploaded_by" UUID NOT NULL,
  "approved_by" UUID,
  "approved_at" TIMESTAMPTZ(6),
  "published_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "edu_resources_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "edu_resources_group_id_version_key" ON "edu_resources"("group_id", "version");
CREATE INDEX "edu_resources_status_category_grade_idx" ON "edu_resources"("status", "category", "grade");
CREATE INDEX "edu_resources_sha256_idx" ON "edu_resources"("sha256");

CREATE TABLE "edu_files" (
  "resource_id" UUID NOT NULL,
  "data" BYTEA NOT NULL,
  CONSTRAINT "edu_files_pkey" PRIMARY KEY ("resource_id"),
  CONSTRAINT "edu_files_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "edu_resources"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "edu_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "resource_id" UUID NOT NULL,
  "actor_id" UUID NOT NULL,
  "action" VARCHAR(20) NOT NULL,
  "detail" VARCHAR(500) NOT NULL DEFAULT '',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "edu_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "edu_events_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "edu_resources"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "edu_events_resource_id_created_at_idx" ON "edu_events"("resource_id", "created_at");

CREATE TABLE "edu_test_cases" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "grade" SMALLINT NOT NULL,
  "subject" VARCHAR(40) NOT NULL,
  "language" VARCHAR(2) NOT NULL DEFAULT 'en',
  "question" TEXT NOT NULL,
  "expected" TEXT,
  "expected_source" VARCHAR(160),
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "edu_test_cases_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "edu_test_runs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "label" VARCHAR(160) NOT NULL,
  "preview_id" UUID,
  "results" JSONB NOT NULL,
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "edu_test_runs_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "learn_sets" ALTER COLUMN "subject" TYPE VARCHAR(40);
