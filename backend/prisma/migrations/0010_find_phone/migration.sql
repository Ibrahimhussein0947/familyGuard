-- 0010: lost or stolen phone: locate now, ring, lost mode, erase FamilyGuard data, last location with its battery level.

ALTER TYPE "CommandType" ADD VALUE 'LOCATE_NOW';
ALTER TYPE "CommandType" ADD VALUE 'RING_DEVICE';
ALTER TYPE "CommandType" ADD VALUE 'ENABLE_LOST_MODE';
ALTER TYPE "CommandType" ADD VALUE 'DISABLE_LOST_MODE';
ALTER TYPE "CommandType" ADD VALUE 'WIPE_DATA';

ALTER TABLE "devices"
  ADD COLUMN "lost_mode_until" TIMESTAMPTZ(6),
  ADD COLUMN "lost_mode_since" TIMESTAMPTZ(6),
  ADD COLUMN "lost_mode_message" VARCHAR(200),
  ADD COLUMN "lost_mode_contact" VARCHAR(20),
  ADD COLUMN "lost_mode_by" UUID,
  ADD COLUMN "wipe_requested_at" TIMESTAMPTZ(6);

ALTER TABLE "device_locations"
  ADD COLUMN "battery_percent" SMALLINT,
  ADD COLUMN "reason" VARCHAR(20);
