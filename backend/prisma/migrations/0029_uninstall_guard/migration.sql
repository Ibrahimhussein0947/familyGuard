-- 0029: whether the phone's uninstall guard is switched on.
ALTER TABLE "devices" ADD COLUMN "uninstall_guard" BOOLEAN NOT NULL DEFAULT false;
