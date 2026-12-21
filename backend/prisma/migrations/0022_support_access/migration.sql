-- 0022: the family owner can let staff read screen-time reports until a given time.
ALTER TABLE "family_accounts" ADD COLUMN "support_access_until" TIMESTAMPTZ(6);
