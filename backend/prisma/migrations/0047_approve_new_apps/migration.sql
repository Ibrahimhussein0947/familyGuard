ALTER TABLE "child_profiles" ADD COLUMN "approve_new_apps" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "installed_applications" ADD COLUMN "held" BOOLEAN NOT NULL DEFAULT false;
