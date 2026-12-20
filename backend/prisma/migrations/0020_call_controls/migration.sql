-- 0020: call controls. A parent-managed blocklist, call quiet hours, a call log (who, when, how long: never audio or message text),
-- an unknown-caller alert, and a "call me" request. Blocking and quiet hours are enforced on the phone from the signed policy; the
-- log needs the child's own switch on the phone.

ALTER TYPE "CommandType" ADD VALUE 'UPDATE_CALL_CONTROLS';
ALTER TYPE "CommandType" ADD VALUE 'CALL_ME';

CREATE TYPE "CallDirection" AS ENUM ('INCOMING', 'OUTGOING', 'MISSED', 'REJECTED', 'BLOCKED');

ALTER TABLE "devices" ADD COLUMN "call_log_consent" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "call_log_permission" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "call_screening_held" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "call_control_settings" (
    "child_id" UUID NOT NULL,
    "log_enabled" BOOLEAN NOT NULL DEFAULT false,
    "unknown_alert_enabled" BOOLEAN NOT NULL DEFAULT false,
    "unknown_alert_threshold" SMALLINT NOT NULL DEFAULT 3,
    "quiet_enabled" BOOLEAN NOT NULL DEFAULT false,
    "quiet_days_mask" SMALLINT NOT NULL DEFAULT 127,
    "quiet_start_minute" SMALLINT NOT NULL DEFAULT 1320,
    "quiet_end_minute" SMALLINT NOT NULL DEFAULT 420,
    "quiet_timezone" VARCHAR(64) NOT NULL DEFAULT 'UTC',
    "quiet_during_bedtime" BOOLEAN NOT NULL DEFAULT false,
    "quiet_during_school" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "call_control_settings_pkey" PRIMARY KEY ("child_id"),
    CONSTRAINT "call_control_settings_threshold_check" CHECK ("unknown_alert_threshold" BETWEEN 2 AND 10),
    CONSTRAINT "call_control_settings_days_check" CHECK ("quiet_days_mask" BETWEEN 1 AND 127),
    CONSTRAINT "call_control_settings_minutes_check" CHECK ("quiet_start_minute" BETWEEN 0 AND 1439 AND "quiet_end_minute" BETWEEN 0 AND 1439 AND "quiet_start_minute" <> "quiet_end_minute")
);

CREATE TABLE "blocked_numbers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "child_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "blocked_numbers_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "blocked_numbers_child_id_phone_key" ON "blocked_numbers"("child_id", "phone");

CREATE TABLE "call_log_entries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "device_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "phone" VARCHAR(32) NOT NULL,
    "name" VARCHAR(80),
    "direction" "CallDirection" NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "duration_sec" INTEGER NOT NULL DEFAULT 0,
    "reason" VARCHAR(40),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "call_log_entries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "call_log_entries_device_id_started_at_phone_direction_key" ON "call_log_entries"("device_id", "started_at", "phone", "direction");
CREATE INDEX "call_log_entries_child_id_started_at_idx" ON "call_log_entries"("child_id", "started_at" DESC);

ALTER TABLE "call_control_settings" ADD CONSTRAINT "call_control_settings_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "blocked_numbers" ADD CONSTRAINT "blocked_numbers_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "call_log_entries" ADD CONSTRAINT "call_log_entries_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "call_log_entries" ADD CONSTRAINT "call_log_entries_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
