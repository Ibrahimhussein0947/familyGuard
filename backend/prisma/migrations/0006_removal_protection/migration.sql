-- 0006: how well the child phone resists the app being removed (reported by the phone on every heartbeat).
-- NONE   = can be uninstalled freely
-- ADMIN  = device-admin is active: Android makes the child switch it off first (a speed bump, not a lock)
-- LOCKED = managed phone: uninstall, force-stop and data clearing are blocked by the system

CREATE TYPE "RemovalProtection" AS ENUM ('NONE', 'ADMIN', 'LOCKED');

ALTER TABLE "devices" ADD COLUMN "removal_protection" "RemovalProtection" NOT NULL DEFAULT 'NONE';
