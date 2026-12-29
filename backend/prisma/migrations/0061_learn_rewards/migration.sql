-- A parent's reward for a child's learning: extra minutes, a promise in words, or both.
CREATE TABLE "learn_rewards" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "child_id" UUID NOT NULL,
  "minutes" INTEGER NOT NULL DEFAULT 0,
  "note" VARCHAR(80) NOT NULL DEFAULT '',
  "given_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "learn_rewards_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "learn_rewards_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "learn_rewards_child_id_created_at_idx" ON "learn_rewards"("child_id", "created_at");
