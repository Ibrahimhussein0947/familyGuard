-- 0026: a checkout started in the parent app. It becomes a payment only after the provider confirms it.
CREATE TABLE "payment_orders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "family_id" UUID NOT NULL,
    "merch_order_id" VARCHAR(40) NOT NULL,
    "plan_code" VARCHAR(30) NOT NULL,
    "months" SMALLINT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "paid_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payment_orders_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "payment_orders_merch_order_id_key" ON "payment_orders"("merch_order_id");
CREATE INDEX "payment_orders_family_id_idx" ON "payment_orders"("family_id");
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "family_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
