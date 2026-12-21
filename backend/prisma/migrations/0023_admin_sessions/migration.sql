-- 0023: one live admin session per staff account, so signing out really ends it.
ALTER TABLE "users" ADD COLUMN "admin_session_id" UUID;
