ALTER TABLE "learn_sets" ADD COLUMN "labels" JSONB;

CREATE TABLE "skill_results" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "child_id" UUID NOT NULL,
    "skill_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "mistake_id" UUID,
    "correct" BOOLEAN NOT NULL,
    "day" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "skill_results_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "skill_results_child_id_skill_id_created_at_idx" ON "skill_results"("child_id", "skill_id", "created_at");

ALTER TABLE "skill_results" ADD CONSTRAINT "skill_results_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "skill_results" ADD CONSTRAINT "skill_results_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "skills"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "skill_results" ADD CONSTRAINT "skill_results_mistake_id_fkey" FOREIGN KEY ("mistake_id") REFERENCES "mistakes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
