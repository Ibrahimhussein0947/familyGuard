-- 0030: real app icons for the parent app.
ALTER TABLE "installed_applications" ADD COLUMN "icon_hash" VARCHAR(64);
CREATE TABLE "app_icons" (
  "hash" VARCHAR(64) NOT NULL,
  "png" BYTEA NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "app_icons_pkey" PRIMARY KEY ("hash")
);
