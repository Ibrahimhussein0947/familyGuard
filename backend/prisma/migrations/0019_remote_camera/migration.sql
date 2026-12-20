-- 0019: remote camera. A guardian can ask a child's phone for one photo or a short video, but only when (1) the guardian turned the
-- feature on for that child and (2) the child switched it on, on the phone. Files are stored encrypted and kept for a limited time.

-- AlterEnum
ALTER TYPE "CommandType" ADD VALUE 'CAPTURE_PHOTO';
ALTER TYPE "CommandType" ADD VALUE 'RECORD_VIDEO';
ALTER TYPE "CommandType" ADD VALUE 'UPDATE_REMOTE_CAMERA';

-- CreateEnum
CREATE TYPE "RemoteMediaKind" AS ENUM ('PHOTO', 'VIDEO');
CREATE TYPE "CameraFacing" AS ENUM ('FRONT', 'BACK');

-- AlterTable
ALTER TABLE "devices" ADD COLUMN "camera_consent" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "camera_permission" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "camera_front" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "camera_back" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "remote_camera_settings" (
    "child_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "max_video_seconds" SMALLINT NOT NULL DEFAULT 15,
    "retention_days" SMALLINT NOT NULL DEFAULT 30,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "remote_camera_settings_pkey" PRIMARY KEY ("child_id"),
    CONSTRAINT "remote_camera_settings_video_check" CHECK ("max_video_seconds" BETWEEN 5 AND 60),
    CONSTRAINT "remote_camera_settings_retention_check" CHECK ("retention_days" BETWEEN 1 AND 90)
);

-- CreateTable
CREATE TABLE "remote_media" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "device_id" UUID NOT NULL,
    "child_id" UUID NOT NULL,
    "command_id" UUID NOT NULL,
    "requested_by" UUID,
    "kind" "RemoteMediaKind" NOT NULL,
    "facing" "CameraFacing" NOT NULL,
    "mime_type" VARCHAR(40) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "duration_ms" INTEGER,
    "sha256" VARCHAR(64) NOT NULL,
    "data" BYTEA NOT NULL,
    "viewed_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "remote_media_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "remote_media_command_id_key" ON "remote_media"("command_id");
CREATE INDEX "remote_media_child_id_created_at_idx" ON "remote_media"("child_id", "created_at" DESC);
CREATE INDEX "remote_media_expires_at_idx" ON "remote_media"("expires_at");

-- AddForeignKey
ALTER TABLE "remote_camera_settings" ADD CONSTRAINT "remote_camera_settings_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "remote_media" ADD CONSTRAINT "remote_media_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "remote_media" ADD CONSTRAINT "remote_media_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
