-- 0005: guardians can turn the weekly summary notification off (on by default).

ALTER TABLE "users" ADD COLUMN "weekly_summary" BOOLEAN NOT NULL DEFAULT true;
