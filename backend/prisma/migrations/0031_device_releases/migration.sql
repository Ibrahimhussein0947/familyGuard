-- 0031: an admin can release a phone for a parent who cannot, after a 24 hour wait that guardians can cancel.
CREATE TABLE "device_releases" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "device_id" UUID NOT NULL,
  "family_id" UUID NOT NULL,
  "requested_by_id" UUID NOT NULL,
  "requester_email" VARCHAR(254) NOT NULL,
  "checked" VARCHAR(300) NOT NULL,
  "status" VARCHAR(10) NOT NULL DEFAULT 'PENDING',
  "release_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "ended_at" TIMESTAMPTZ(6),
  "ended_by_id" UUID,
  CONSTRAINT "device_releases_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "device_releases_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "device_releases_family_id_status_idx" ON "device_releases"("family_id", "status");
CREATE INDEX "device_releases_status_release_at_idx" ON "device_releases"("status", "release_at");
CREATE UNIQUE INDEX "device_releases_one_pending" ON "device_releases"("device_id") WHERE "status" = 'PENDING';
