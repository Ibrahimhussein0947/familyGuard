CREATE TABLE "learn_wishes" (
  "child_id" UUID NOT NULL REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "wish" VARCHAR(200) NOT NULL,
  "steps" JSONB NOT NULL,
  "by_ai" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "learn_wishes_pkey" PRIMARY KEY ("child_id")
);
