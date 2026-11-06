-- 0003: audit logs stay append-only, but must survive account/family deletion.
-- ON DELETE SET NULL on actor_user_id / actor_device_id / family_id performs an UPDATE,
-- which the blanket append-only trigger rejected (found by tests/db/schema.test.ts).
-- Allow ONLY those foreign-key columns to change, and only to NULL.

DROP TRIGGER audit_logs_no_update ON "audit_logs";

CREATE FUNCTION fg_audit_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.action IS DISTINCT FROM OLD.action
     OR NEW.entity IS DISTINCT FROM OLD.entity
     OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
     OR NEW.metadata IS DISTINCT FROM OLD.metadata
     OR NEW.ip IS DISTINCT FROM OLD.ip
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR (NEW.actor_user_id IS NOT NULL AND NEW.actor_user_id IS DISTINCT FROM OLD.actor_user_id)
     OR (NEW.actor_device_id IS NOT NULL AND NEW.actor_device_id IS DISTINCT FROM OLD.actor_device_id)
     OR (NEW.family_id IS NOT NULL AND NEW.family_id IS DISTINCT FROM OLD.family_id)
  THEN
    RAISE EXCEPTION 'audit_logs is append-only' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_guard BEFORE UPDATE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION fg_audit_guard();
