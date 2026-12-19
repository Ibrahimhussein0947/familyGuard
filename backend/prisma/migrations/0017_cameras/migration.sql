-- 0017: home security cameras. FamilyGuard never stores a camera's stream address or login - a local bridge the
-- parent runs talks to the camera and only ever sends this server a JPEG snapshot, authenticated with its own
-- rotating credential (mirrors device_credentials). Snapshot bytes are purged well before the event row (retention).

-- CreateEnum
CREATE TYPE "CameraStatus" AS ENUM ('PENDING', 'ONLINE', 'OFFLINE');

-- CreateEnum
CREATE TYPE "CameraEventKind" AS ENUM ('PERSON', 'MOTION', 'UNKNOWN');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'CAMERA_ALERT';

-- CreateTable
CREATE TABLE "cameras" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "family_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "location" VARCHAR(80),
    "ai_monitoring_enabled" BOOLEAN NOT NULL DEFAULT true,
    "status" "CameraStatus" NOT NULL DEFAULT 'PENDING',
    "last_seen_at" TIMESTAMPTZ(6),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "cameras_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "camera_credentials" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "camera_id" UUID NOT NULL,
    "token_hash" VARCHAR(128) NOT NULL,
    "family_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "camera_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "camera_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "camera_id" UUID NOT NULL,
    "kind" "CameraEventKind" NOT NULL,
    "confidence" SMALLINT,
    "note" VARCHAR(240),
    "reviewed_at" TIMESTAMPTZ(6),
    "image_data" BYTEA,
    "image_type" VARCHAR(40),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "camera_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cameras_family_id_idx" ON "cameras"("family_id");

-- CreateIndex
CREATE UNIQUE INDEX "camera_credentials_token_hash_key" ON "camera_credentials"("token_hash");

-- CreateIndex
CREATE INDEX "camera_credentials_camera_id_idx" ON "camera_credentials"("camera_id");

-- CreateIndex
CREATE INDEX "camera_credentials_family_id_idx" ON "camera_credentials"("family_id");

-- CreateIndex
CREATE INDEX "camera_events_camera_id_created_at_idx" ON "camera_events"("camera_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "cameras" ADD CONSTRAINT "cameras_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "family_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cameras" ADD CONSTRAINT "cameras_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "camera_credentials" ADD CONSTRAINT "camera_credentials_camera_id_fkey" FOREIGN KEY ("camera_id") REFERENCES "cameras"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "camera_events" ADD CONSTRAINT "camera_events_camera_id_fkey" FOREIGN KEY ("camera_id") REFERENCES "cameras"("id") ON DELETE CASCADE ON UPDATE CASCADE;
