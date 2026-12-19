-- 0015: a removal password a guardian can require before FamilyGuard is removed from the child's phone.
-- Only a salted PBKDF2 hash is stored; the phone checks a typed password offline against it.

ALTER TYPE "CommandType" ADD VALUE 'UPDATE_REMOVAL_PIN';

ALTER TABLE "child_profiles"
  ADD COLUMN "removal_pin_salt" TEXT,
  ADD COLUMN "removal_pin_hash" TEXT,
  ADD COLUMN "removal_pin_iterations" INTEGER,
  ADD COLUMN "removal_pin_set_at" TIMESTAMPTZ(6);
