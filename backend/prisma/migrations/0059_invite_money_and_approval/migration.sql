-- Money for invites, paid by staff, and children asking their parent about membership or inviting.
ALTER TABLE "subscription_plans" ADD COLUMN "invite_reward_cents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "family_accounts" ADD COLUMN "payout_kind" VARCHAR(20), ADD COLUMN "payout_name" VARCHAR(80), ADD COLUMN "payout_account" VARCHAR(40);

CREATE TABLE "invite_rewards" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "family_id" UUID NOT NULL,
    "invited_family_id" UUID NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'OWED',
    "reference" VARCHAR(60),
    "paid_by" UUID,
    "paid_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "invite_rewards_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "invite_rewards_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "family_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "invite_rewards_invited_family_id_key" ON "invite_rewards"("invited_family_id");
CREATE INDEX "invite_rewards_status_created_at_idx" ON "invite_rewards"("status", "created_at");
CREATE INDEX "invite_rewards_family_id_idx" ON "invite_rewards"("family_id");

CREATE TABLE "membership_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "child_id" UUID NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(6),
    CONSTRAINT "membership_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "membership_requests_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "membership_requests_child_id_status_idx" ON "membership_requests"("child_id", "status");
CREATE UNIQUE INDEX "membership_requests_one_pending" ON "membership_requests"("child_id", "kind") WHERE "status" = 'PENDING';
