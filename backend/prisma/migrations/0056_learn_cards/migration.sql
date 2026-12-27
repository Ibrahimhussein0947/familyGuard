-- Where each flashcard stands for a child.
CREATE TABLE "learn_cards" (
  "child_id" UUID NOT NULL,
  "question_id" UUID NOT NULL,
  "box" SMALLINT NOT NULL,
  "due" DATE NOT NULL,
  "first" DATE NOT NULL,
  CONSTRAINT "learn_cards_pkey" PRIMARY KEY ("child_id", "question_id"),
  CONSTRAINT "learn_cards_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "learn_cards_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "learning_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "learn_cards_question_id_idx" ON "learn_cards"("question_id");
