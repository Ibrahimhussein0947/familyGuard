-- Messages an administrator sends to everybody.
CREATE TABLE "announcements" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "title" VARCHAR(120) NOT NULL,
  "body" VARCHAR(400) NOT NULL,
  "audience" VARCHAR(8) NOT NULL,
  "by_app" BOOLEAN NOT NULL,
  "by_email" BOOLEAN NOT NULL,
  "parents" INTEGER NOT NULL DEFAULT 0,
  "child_phones" INTEGER NOT NULL DEFAULT 0,
  "emails_sent" INTEGER NOT NULL DEFAULT 0,
  "emails_failed" INTEGER NOT NULL DEFAULT 0,
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "announcements_created_at_idx" ON "announcements"("created_at" DESC);
