-- 0009: safety features: safe zones, SOS, safety signals, battery/removal escalation, domain-level browsing summary, trusted contacts.

ALTER TYPE "NotificationType" ADD VALUE 'SAFETY_ALERT';
ALTER TYPE "CommandType" ADD VALUE 'UPDATE_TRUSTED_CONTACTS';

CREATE TYPE "ZoneKind" AS ENUM ('HOME', 'SCHOOL', 'OTHER');
CREATE TYPE "SignalKind" AS ENUM ('NEW_APP', 'HEAVY_USAGE');

ALTER TABLE "child_profiles" ADD COLUMN "trusted_contacts_only" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "devices"
  ADD COLUMN "battery_percent" SMALLINT,
  ADD COLUMN "battery_charging" BOOLEAN,
  ADD COLUMN "low_battery_alerted_at" TIMESTAMPTZ(6),
  ADD COLUMN "protection_lost_at" TIMESTAMPTZ(6),
  ADD COLUMN "protection_alert_count" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "safe_zones" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "child_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "kind" "ZoneKind" NOT NULL DEFAULT 'OTHER',
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "radius_m" INTEGER NOT NULL,
    "inside" BOOLEAN,
    "changed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "safe_zones_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "safe_zones_child_id_idx" ON "safe_zones"("child_id");
ALTER TABLE "safe_zones" ADD CONSTRAINT "safe_zones_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "sos_alerts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "child_id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "accuracy_m" DOUBLE PRECISION,
    "message" VARCHAR(200),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledged_at" TIMESTAMPTZ(6),
    "acknowledged_by" UUID,
    CONSTRAINT "sos_alerts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "sos_alerts_child_id_created_at_idx" ON "sos_alerts"("child_id", "created_at" DESC);
ALTER TABLE "sos_alerts" ADD CONSTRAINT "sos_alerts_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sos_alerts" ADD CONSTRAINT "sos_alerts_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "safety_signals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "child_id" UUID NOT NULL,
    "device_id" UUID,
    "kind" "SignalKind" NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "detail" VARCHAR(300) NOT NULL,
    "package_name" VARCHAR(255),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dismissed_at" TIMESTAMPTZ(6),
    CONSTRAINT "safety_signals_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "safety_signals_child_id_created_at_idx" ON "safety_signals"("child_id", "created_at" DESC);
ALTER TABLE "safety_signals" ADD CONSTRAINT "safety_signals_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "safety_signals" ADD CONSTRAINT "safety_signals_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "web_domain_usage" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "device_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "usage_date" DATE NOT NULL,
    "domain" VARCHAR(253) NOT NULL,
    "category" VARCHAR(40) NOT NULL,
    "visits" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "web_domain_usage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "web_domain_usage_device_id_usage_date_domain_key" ON "web_domain_usage"("device_id", "usage_date", "domain");
CREATE INDEX "web_domain_usage_child_id_usage_date_idx" ON "web_domain_usage"("child_id", "usage_date");
ALTER TABLE "web_domain_usage" ADD CONSTRAINT "web_domain_usage_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "web_domain_usage" ADD CONSTRAINT "web_domain_usage_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "trusted_contacts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "child_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "trusted_contacts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "trusted_contacts_child_id_phone_key" ON "trusted_contacts"("child_id", "phone");
ALTER TABLE "trusted_contacts" ADD CONSTRAINT "trusted_contacts_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
