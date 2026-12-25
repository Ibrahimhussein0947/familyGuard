-- AlterTable
ALTER TABLE "learning_questions" ADD COLUMN     "option_mistakes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "skill_id" UUID;

-- CreateTable
CREATE TABLE "skills" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "grade" SMALLINT NOT NULL,
    "subject" VARCHAR(40) NOT NULL,
    "topic" VARCHAR(80) NOT NULL,
    "code" VARCHAR(12) NOT NULL,
    "name" JSONB NOT NULL,
    "position" SMALLINT NOT NULL DEFAULT 0,
    "status" VARCHAR(10) NOT NULL DEFAULT 'DRAFT',
    "created_by" UUID NOT NULL,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),

    CONSTRAINT "skills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "skill_prerequisites" (
    "skill_id" UUID NOT NULL,
    "needs_skill_id" UUID NOT NULL,

    CONSTRAINT "skill_prerequisites_pkey" PRIMARY KEY ("skill_id","needs_skill_id")
);

-- CreateTable
CREATE TABLE "mistakes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "skill_id" UUID NOT NULL,
    "code" VARCHAR(12) NOT NULL,
    "description" JSONB NOT NULL,
    "pupil_hint" JSONB NOT NULL,
    "parent_advice" JSONB NOT NULL,

    CONSTRAINT "mistakes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "skills_grade_subject_code_key" ON "skills"("grade", "subject", "code");

-- CreateIndex
CREATE UNIQUE INDEX "mistakes_skill_id_code_key" ON "mistakes"("skill_id", "code");

-- AddForeignKey
ALTER TABLE "skill_prerequisites" ADD CONSTRAINT "skill_prerequisites_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "skills"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skill_prerequisites" ADD CONSTRAINT "skill_prerequisites_needs_skill_id_fkey" FOREIGN KEY ("needs_skill_id") REFERENCES "skills"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mistakes" ADD CONSTRAINT "mistakes_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "skills"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "learning_questions" ADD CONSTRAINT "learning_questions_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "skills"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Labels point at options by position. Whatever edits a question (several screens can), stale labels must not survive.
CREATE FUNCTION clear_question_labels() RETURNS trigger AS $$
BEGIN
  IF (NEW.grade, NEW.subject, NEW.topic) IS DISTINCT FROM (OLD.grade, OLD.subject, OLD.topic) THEN
    NEW.skill_id := NULL;
  END IF;
  IF NEW.skill_id IS NULL OR (NEW.options, NEW.answer_index) IS DISTINCT FROM (OLD.options, OLD.answer_index) THEN
    NEW.option_mistakes := ARRAY[]::TEXT[];
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER learning_questions_labels BEFORE UPDATE ON "learning_questions" FOR EACH ROW EXECUTE FUNCTION clear_question_labels();
