CREATE TABLE "vault_runs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "child_id" UUID NOT NULL,
  "level" INTEGER NOT NULL,
  "puzzle" JSONB NOT NULL,
  "moves" JSONB,
  "status" VARCHAR(10) NOT NULL DEFAULT 'OPEN',
  "stars" SMALLINT,
  "reason" VARCHAR(40),
  "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finished_at" TIMESTAMPTZ(6),
  CONSTRAINT "vault_runs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vault_runs_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "vault_runs_child_id_level_idx" ON "vault_runs"("child_id", "level");

-- Double entry: every award is two rows that add up to zero. "award" makes a star payable once.
CREATE TABLE "reward_ledger" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "child_id" UUID NOT NULL,
  "award" VARCHAR(80) NOT NULL,
  "account" VARCHAR(60) NOT NULL,
  "unit" VARCHAR(6) NOT NULL,
  "amount" INTEGER NOT NULL,
  "run_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "reward_ledger_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "reward_ledger_unit_check" CHECK ("unit" IN ('XP', 'CREDIT')),
  CONSTRAINT "reward_ledger_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "reward_ledger_award_account_unit_key" ON "reward_ledger"("award", "account", "unit");
CREATE INDEX "reward_ledger_account_unit_idx" ON "reward_ledger"("account", "unit");
CREATE INDEX "reward_ledger_child_id_idx" ON "reward_ledger"("child_id");
