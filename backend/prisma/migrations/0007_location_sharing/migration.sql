-- 0007: optional, opt-in location sharing.
-- Off by default. A guardian must turn it on (signed policy flag); the child's phone then asks the child for the
-- Android location permission (our own consent step on top of that). No fix is ever sent before both have happened.

ALTER TYPE "CommandType" ADD VALUE 'UPDATE_LOCATION_SHARING';

ALTER TABLE "child_profiles" ADD COLUMN "location_sharing_enabled" BOOLEAN NOT NULL DEFAULT false;

-- Append-only location fixes reported by a device. Short retention (see RetentionService): this is far more
-- sensitive than app-usage minutes, so it is kept for a much shorter time.
CREATE TABLE "device_locations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "device_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracy_m" DOUBLE PRECISION,
    "captured_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_locations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "device_locations_device_id_captured_at_idx" ON "device_locations"("device_id", "captured_at" DESC);
CREATE INDEX "device_locations_child_id_captured_at_idx" ON "device_locations"("child_id", "captured_at" DESC);

ALTER TABLE "device_locations" ADD CONSTRAINT "device_locations_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
