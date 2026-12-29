ALTER TABLE "child_profiles" ADD COLUMN "contacts_shared_at" TIMESTAMPTZ(6);
ALTER TABLE "blocked_numbers" ADD COLUMN "added_by_child" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "phone_contacts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "child_id" UUID NOT NULL,
  "name" VARCHAR(60) NOT NULL,
  "phone" VARCHAR(20) NOT NULL,
  CONSTRAINT "phone_contacts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "phone_contacts_child_id_fkey" FOREIGN KEY ("child_id") REFERENCES "child_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "phone_contacts_child_id_phone_key" ON "phone_contacts"("child_id", "phone");
