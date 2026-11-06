-- 0008: whether the child has granted the location permission, reported on every heartbeat.
-- Lets the parent app tell "sharing on, waiting for the child to grant the permission" apart from
-- "sharing on, no fix received yet" instead of just showing nothing in both cases.

ALTER TABLE "devices" ADD COLUMN "location_permission" BOOLEAN NOT NULL DEFAULT false;
