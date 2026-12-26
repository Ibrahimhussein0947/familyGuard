-- Drawn, narrated lessons made from an approved passage and shown only after a review.
CREATE TABLE "picture_lessons" (
  "id"          UUID NOT NULL DEFAULT gen_random_uuid(),
  "passage_id"  UUID NOT NULL,
  "title"       VARCHAR(120) NOT NULL,
  "slides"      JSONB NOT NULL,
  "origin"      VARCHAR(6) NOT NULL,
  "status"      VARCHAR(10) NOT NULL DEFAULT 'DRAFT',
  "created_by"  UUID NOT NULL,
  "reviewed_by" UUID,
  "reviewed_at" TIMESTAMPTZ(6),
  "created_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "picture_lessons_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "picture_lessons_passage_id_fkey" FOREIGN KEY ("passage_id") REFERENCES "learning_passages"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "picture_lessons_passage_id_idx" ON "picture_lessons"("passage_id");
