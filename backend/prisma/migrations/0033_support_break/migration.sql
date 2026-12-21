-- 0033: a child can ask staff for a break when no parent can be reached.
ALTER TABLE "additional_time_requests" ADD COLUMN "audience" VARCHAR(10) NOT NULL DEFAULT 'PARENT';
ALTER TABLE "additional_time_requests" ADD CONSTRAINT "additional_time_requests_audience_chk" CHECK ("audience" IN ('PARENT', 'SUPPORT'));
ALTER TABLE "child_profiles" ADD COLUMN "support_break_until" TIMESTAMPTZ(6);
