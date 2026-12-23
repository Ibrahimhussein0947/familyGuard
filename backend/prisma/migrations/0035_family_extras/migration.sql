ALTER TABLE "family_accounts" ADD COLUMN "phone_free_start" SMALLINT, ADD COLUMN "phone_free_end" SMALLINT;
ALTER TABLE "child_profiles" ADD COLUMN "quiz_enabled" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "sos_sms_phone" VARCHAR(20);
CREATE TABLE "pledge_checks" (
  "family_id" UUID NOT NULL REFERENCES "family_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "user_id" UUID NOT NULL,
  "day" DATE NOT NULL,
  "kept" BOOLEAN NOT NULL,
  CONSTRAINT "pledge_checks_pkey" PRIMARY KEY ("family_id", "user_id", "day")
);
CREATE TABLE "quiz_attempts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "child_id" UUID NOT NULL REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "answers" INTEGER[],
  "used_at" TIMESTAMPTZ(6),
  "passed" BOOLEAN NOT NULL DEFAULT false,
  "day" DATE NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "quiz_attempts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "quiz_attempts_child_id_day_idx" ON "quiz_attempts"("child_id", "day");
