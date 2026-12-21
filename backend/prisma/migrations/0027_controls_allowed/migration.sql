-- 0027: a child's phone must allow the controls before they are enforced. Phones paired before this feature are treated as allowed.
ALTER TABLE "devices" ADD COLUMN "controls_allowed_at" TIMESTAMPTZ(6);
UPDATE "devices" SET "controls_allowed_at" = "created_at";
