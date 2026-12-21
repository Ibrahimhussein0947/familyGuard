-- 0028: the family owner can let staff change settings (not read anything private) until a given time.
ALTER TABLE "family_accounts" ADD COLUMN "support_help_until" TIMESTAMPTZ(6);
