-- Learn membership a parent pays for, and parent invites that earn free days.
ALTER TABLE "family_accounts"
  ADD COLUMN "learn_until" TIMESTAMPTZ(6),
  ADD COLUMN "invite_code" VARCHAR(12),
  ADD COLUMN "invited_by_family_id" UUID,
  ADD COLUMN "invite_rewarded_at" TIMESTAMPTZ(6);
CREATE UNIQUE INDEX "family_accounts_invite_code_key" ON "family_accounts"("invite_code");
CREATE INDEX "family_accounts_invited_by_family_id_idx" ON "family_accounts"("invited_by_family_id");
ALTER TABLE "child_profiles" ADD COLUMN "learn_asked_at" TIMESTAMPTZ(6);
