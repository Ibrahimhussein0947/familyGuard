-- Longer lessons made in the background from a chapter of a pupil's own document. Deleted with the document.
CREATE TABLE "learn_lessons" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "doc_id" UUID NOT NULL,
  "child_id" UUID NOT NULL,
  "title" VARCHAR(120) NOT NULL,
  "from_page" INTEGER NOT NULL,
  "to_page" INTEGER NOT NULL,
  "level" VARCHAR(12) NOT NULL,
  "status" VARCHAR(8) NOT NULL DEFAULT 'MAKING',
  "lesson" JSONB,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "learn_lessons_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "learn_lessons_doc_id_idx" ON "learn_lessons"("doc_id");
ALTER TABLE "learn_lessons" ADD CONSTRAINT "learn_lessons_doc_id_fkey" FOREIGN KEY ("doc_id") REFERENCES "learn_docs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
