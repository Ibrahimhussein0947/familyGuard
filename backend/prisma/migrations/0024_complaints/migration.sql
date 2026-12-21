-- 0024: complaints sent to FamilyGuard staff by a parent (user_id) or from a child's phone (user_id null, child_id set).
CREATE TYPE "ComplaintCategory" AS ENUM ('SAFETY', 'APP_PROBLEM', 'ACCOUNT', 'OTHER');
CREATE TYPE "ComplaintStatus" AS ENUM ('OPEN', 'ANSWERED', 'RESOLVED');

CREATE TABLE "complaints" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "family_id" UUID NOT NULL,
    "user_id" UUID,
    "child_id" UUID,
    "category" "ComplaintCategory" NOT NULL,
    "message" VARCHAR(1000) NOT NULL,
    "status" "ComplaintStatus" NOT NULL DEFAULT 'OPEN',
    "reply" VARCHAR(1000),
    "replied_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "complaints_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "complaints_one_sender_check" CHECK (("user_id" IS NULL) <> ("child_id" IS NULL))
);
CREATE INDEX "complaints_status_created_at_idx" ON "complaints"("status", "created_at" DESC);
CREATE INDEX "complaints_user_id_idx" ON "complaints"("user_id");
CREATE INDEX "complaints_child_id_idx" ON "complaints"("child_id");
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "family_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
