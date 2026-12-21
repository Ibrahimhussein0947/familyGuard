-- 0025: money received, recorded by staff. FamilyGuard does not move money itself; a row says a payment happened elsewhere.
-- A row is never deleted: a mistake is voided. It stays when the family is deleted, without any link to the person.
CREATE TABLE "payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "family_id" UUID,
    "plan_code" VARCHAR(30) NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "months" SMALLINT NOT NULL,
    "method" VARCHAR(20) NOT NULL,
    "reference" VARCHAR(120) NOT NULL,
    "recorded_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMPTZ(6),
    CONSTRAINT "payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payments_amount_check" CHECK ("amount_cents" > 0),
    CONSTRAINT "payments_months_check" CHECK ("months" BETWEEN 1 AND 36)
);
CREATE INDEX "payments_created_at_idx" ON "payments"("created_at" DESC);
-- the same receipt cannot be entered twice
CREATE UNIQUE INDEX "payments_method_reference_live" ON "payments"("method", "reference") WHERE "voided_at" IS NULL;
ALTER TABLE "payments" ADD CONSTRAINT "payments_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "family_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
