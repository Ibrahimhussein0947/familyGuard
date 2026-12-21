-- 0021: two-step login for staff accounts (ADMIN / SUPPORT). The authenticator secret is stored encrypted.
ALTER TABLE "users" ADD COLUMN "totp_secret" VARCHAR(255),
ADD COLUMN "totp_last_step" INTEGER;
