-- Coins join XP and Reward Credits in the ledger. They only buy things inside the games.
ALTER TABLE "reward_ledger" DROP CONSTRAINT "reward_ledger_unit_check";
ALTER TABLE "reward_ledger" ADD CONSTRAINT "reward_ledger_unit_check" CHECK ("unit" IN ('XP', 'CREDIT', 'COIN'));

CREATE TABLE "arena_rooms" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" VARCHAR(6) NOT NULL,
  "host_id" UUID NOT NULL,
  "game" VARCHAR(10) NOT NULL,
  "level" SMALLINT NOT NULL,
  "status" VARCHAR(8) NOT NULL DEFAULT 'LOBBY',
  "questions" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "started_at" TIMESTAMPTZ(6),
  CONSTRAINT "arena_rooms_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "arena_rooms_host_id_fkey" FOREIGN KEY ("host_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "arena_rooms_code_key" ON "arena_rooms"("code");
CREATE INDEX "arena_rooms_host_id_status_idx" ON "arena_rooms"("host_id", "status");

CREATE TABLE "arena_players" (
  "room_id" UUID NOT NULL,
  "child_id" UUID NOT NULL,
  "answered" SMALLINT NOT NULL DEFAULT 0,
  "points" INTEGER NOT NULL DEFAULT 0,
  "place" SMALLINT,
  "coins" INTEGER NOT NULL DEFAULT 0,
  "joined_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_at" TIMESTAMPTZ(6),
  CONSTRAINT "arena_players_pkey" PRIMARY KEY ("room_id", "child_id"),
  CONSTRAINT "arena_players_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "arena_rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "arena_players_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "arena_players_child_id_idx" ON "arena_players"("child_id");
