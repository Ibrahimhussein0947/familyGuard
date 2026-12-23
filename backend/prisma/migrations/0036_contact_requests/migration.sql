CREATE TABLE "contact_requests" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "child_id" UUID NOT NULL REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" VARCHAR(60) NOT NULL,
  "phone" VARCHAR(20) NOT NULL,
  "status" VARCHAR(10) NOT NULL DEFAULT 'PENDING',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "contact_requests_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "contact_requests_child_id_status_idx" ON "contact_requests"("child_id", "status");
