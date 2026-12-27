-- What each lesson passage means, as numbers, for finding it when a question uses other words.
CREATE TABLE "passage_vectors" (
    "passage_id" UUID NOT NULL,
    "key" VARCHAR(160) NOT NULL,
    "vector" DOUBLE PRECISION[],
    CONSTRAINT "passage_vectors_pkey" PRIMARY KEY ("passage_id"),
    CONSTRAINT "passage_vectors_passage_id_fkey" FOREIGN KEY ("passage_id") REFERENCES "learning_passages"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
