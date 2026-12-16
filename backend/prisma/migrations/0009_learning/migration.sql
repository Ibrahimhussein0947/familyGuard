-- CreateTable
CREATE TABLE "learn_subjects" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(60) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "level" VARCHAR(40) NOT NULL,
    "curriculum" VARCHAR(60) NOT NULL DEFAULT 'default',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "learn_subjects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learn_topics" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "subject_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "position" SMALLINT NOT NULL DEFAULT 0,

    CONSTRAINT "learn_topics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learn_concepts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "topic_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "position" SMALLINT NOT NULL DEFAULT 0,

    CONSTRAINT "learn_concepts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learn_concept_prereqs" (
    "concept_id" UUID NOT NULL,
    "requires_id" UUID NOT NULL,

    CONSTRAINT "learn_concept_prereqs_pkey" PRIMARY KEY ("concept_id","requires_id")
);

-- CreateTable
CREATE TABLE "learn_questions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "concept_id" UUID NOT NULL,
    "stem" VARCHAR(1000) NOT NULL,
    "options" JSONB NOT NULL,
    "correct_index" SMALLINT NOT NULL,
    "difficulty" SMALLINT NOT NULL DEFAULT 2,
    "explanation" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "learn_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learn_responses" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "child_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "chosen_index" SMALLINT NOT NULL,
    "is_correct" BOOLEAN NOT NULL,
    "time_ms" INTEGER,
    "client_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "learn_responses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learn_mastery" (
    "child_id" UUID NOT NULL,
    "concept_id" UUID NOT NULL,
    "p_mastery" DOUBLE PRECISION NOT NULL,
    "evidence" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "learn_mastery_pkey" PRIMARY KEY ("child_id","concept_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "learn_subjects_code_key" ON "learn_subjects"("code");

-- CreateIndex
CREATE INDEX "learn_topics_subject_id_position_idx" ON "learn_topics"("subject_id", "position");

-- CreateIndex
CREATE INDEX "learn_concepts_topic_id_position_idx" ON "learn_concepts"("topic_id", "position");

-- CreateIndex
CREATE INDEX "learn_concept_prereqs_requires_id_idx" ON "learn_concept_prereqs"("requires_id");

-- CreateIndex
CREATE INDEX "learn_questions_concept_id_difficulty_idx" ON "learn_questions"("concept_id", "difficulty");

-- CreateIndex
CREATE INDEX "learn_responses_child_id_created_at_idx" ON "learn_responses"("child_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "learn_responses_question_id_idx" ON "learn_responses"("question_id");

-- CreateIndex
CREATE UNIQUE INDEX "learn_responses_child_id_client_id_key" ON "learn_responses"("child_id", "client_id");

-- AddForeignKey
ALTER TABLE "learn_topics" ADD CONSTRAINT "learn_topics_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "learn_subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learn_concepts" ADD CONSTRAINT "learn_concepts_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "learn_topics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learn_concept_prereqs" ADD CONSTRAINT "learn_concept_prereqs_concept_id_fkey" FOREIGN KEY ("concept_id") REFERENCES "learn_concepts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learn_concept_prereqs" ADD CONSTRAINT "learn_concept_prereqs_requires_id_fkey" FOREIGN KEY ("requires_id") REFERENCES "learn_concepts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learn_questions" ADD CONSTRAINT "learn_questions_concept_id_fkey" FOREIGN KEY ("concept_id") REFERENCES "learn_concepts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learn_responses" ADD CONSTRAINT "learn_responses_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learn_responses" ADD CONSTRAINT "learn_responses_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "learn_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learn_mastery" ADD CONSTRAINT "learn_mastery_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learn_mastery" ADD CONSTRAINT "learn_mastery_concept_id_fkey" FOREIGN KEY ("concept_id") REFERENCES "learn_concepts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rules Prisma cannot express (same approach as 0002_constraints).
ALTER TABLE "learn_questions" ADD CONSTRAINT "learn_questions_difficulty_chk" CHECK ("difficulty" BETWEEN 1 AND 3);
ALTER TABLE "learn_questions" ADD CONSTRAINT "learn_questions_correct_index_chk" CHECK ("correct_index" >= 0);
ALTER TABLE "learn_questions" ADD CONSTRAINT "learn_questions_options_chk" CHECK (jsonb_typeof("options") = 'array' AND jsonb_array_length("options") BETWEEN 2 AND 6 AND "correct_index" < jsonb_array_length("options"));
ALTER TABLE "learn_responses" ADD CONSTRAINT "learn_responses_chosen_index_chk" CHECK ("chosen_index" >= 0);
ALTER TABLE "learn_mastery" ADD CONSTRAINT "learn_mastery_p_chk" CHECK ("p_mastery" BETWEEN 0 AND 1);
ALTER TABLE "learn_concept_prereqs" ADD CONSTRAINT "learn_concept_prereqs_self_chk" CHECK ("concept_id" <> "requires_id");
