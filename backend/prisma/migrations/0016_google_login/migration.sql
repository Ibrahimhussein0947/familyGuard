-- 0016: sign in with Google. An account may have no password (Google only) and is matched by Google's stable id, never by email alone.

ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;
ALTER TABLE "users" ADD COLUMN "google_sub" VARCHAR(64);
CREATE UNIQUE INDEX "users_google_sub_key" ON "users"("google_sub");
