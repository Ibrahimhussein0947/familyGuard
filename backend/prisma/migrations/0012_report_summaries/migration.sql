-- Optional daily and monthly report notifications, next to the weekly one.
ALTER TABLE "users" ADD COLUMN "daily_summary" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "monthly_summary" BOOLEAN NOT NULL DEFAULT true;
