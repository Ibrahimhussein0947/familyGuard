ALTER TABLE "child_profiles" ADD COLUMN "game_code" VARCHAR(8);
CREATE UNIQUE INDEX "child_profiles_game_code_key" ON "child_profiles"("game_code");

CREATE TABLE "game_friends" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "asker_id" UUID NOT NULL,
  "asked_id" UUID NOT NULL,
  "asker_ok" BOOLEAN NOT NULL DEFAULT false,
  "asked_ok" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "game_friends_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "game_friends_asker_id_fkey" FOREIGN KEY ("asker_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "game_friends_asked_id_fkey" FOREIGN KEY ("asked_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "game_friends_asker_id_asked_id_key" ON "game_friends"("asker_id", "asked_id");
CREATE INDEX "game_friends_asked_id_idx" ON "game_friends"("asked_id");

CREATE TABLE "game_scores" (
  "child_id" UUID NOT NULL,
  "day" DATE NOT NULL,
  "metres" INTEGER NOT NULL,
  CONSTRAINT "game_scores_pkey" PRIMARY KEY ("child_id", "day"),
  CONSTRAINT "game_scores_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
