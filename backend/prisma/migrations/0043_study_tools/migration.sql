ALTER TABLE "child_profiles" ADD COLUMN "uploads_enabled" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "learn_docs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "child_id" UUID NOT NULL REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "title" VARCHAR(120) NOT NULL,
  "pages" TEXT[],
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "learn_docs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "learn_docs_child_id_idx" ON "learn_docs"("child_id");
CREATE TABLE "learn_steps" (
  "child_id" UUID NOT NULL REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "track" VARCHAR(20) NOT NULL,
  "step" SMALLINT NOT NULL,
  "done_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "learn_steps_pkey" PRIMARY KEY ("child_id", "track", "step")
);
