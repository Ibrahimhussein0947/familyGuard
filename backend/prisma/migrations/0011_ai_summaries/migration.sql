-- Opt-in AI weekly summaries (off by default) and the stored summaries.
ALTER TABLE "family_accounts" ADD COLUMN "ai_summaries_enabled" BOOLEAN NOT NULL DEFAULT false,
                              ADD COLUMN "ai_summaries_enabled_at" TIMESTAMPTZ(6);

CREATE TABLE "ai_weekly_summaries" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "child_id" UUID NOT NULL,
  "window_to" DATE NOT NULL,
  "text" VARCHAR(1200) NOT NULL,
  "talking_points" JSONB NOT NULL,
  "model" VARCHAR(60) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ai_weekly_summaries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ai_weekly_summaries_child_id_window_to_key" ON "ai_weekly_summaries"("child_id", "window_to");
ALTER TABLE "ai_weekly_summaries" ADD CONSTRAINT "ai_weekly_summaries_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
