-- Accounts staff ask parents to pay into, and the receipts parents send afterwards.
CREATE TABLE "payment_methods" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" VARCHAR(20) NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "account_name" VARCHAR(80) NOT NULL,
    "account_number" VARCHAR(40) NOT NULL,
    "instructions" VARCHAR(300),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payment_methods_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "payment_claims" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "family_id" UUID NOT NULL,
    "plan_code" VARCHAR(30) NOT NULL,
    "months" SMALLINT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "method_kind" VARCHAR(20) NOT NULL,
    "paid_to" VARCHAR(160) NOT NULL,
    "transaction_no" VARCHAR(40) NOT NULL,
    "receipt" BYTEA NOT NULL,
    "receipt_mime" VARCHAR(40) NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'PENDING',
    "reason" VARCHAR(200),
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payment_claims_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payment_claims_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "family_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "payment_claims_status_created_at_idx" ON "payment_claims"("status", "created_at");
CREATE INDEX "payment_claims_family_id_idx" ON "payment_claims"("family_id");
-- one transaction pays once; a rejected claim may be sent again
CREATE UNIQUE INDEX "payment_claims_transaction_live" ON "payment_claims"("method_kind", "transaction_no") WHERE "status" <> 'REJECTED';
