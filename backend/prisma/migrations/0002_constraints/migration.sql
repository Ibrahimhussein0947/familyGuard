-- 0002: data validation that Prisma cannot express (CHECKs, partial indexes, triggers)

-- ───── identity ─────
ALTER TABLE "users"
  ADD CONSTRAINT users_email_lowercase CHECK (email = lower(email)),
  ADD CONSTRAINT users_email_shape CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');

ALTER TABLE "child_profiles"
  ADD CONSTRAINT child_birth_year_range CHECK (birth_year BETWEEN 1990 AND 2100);

ALTER TABLE "devices"
  ADD CONSTRAINT devices_platform_known CHECK (platform IN ('android', 'ios'));

-- exactly one OWNER per family
CREATE UNIQUE INDEX family_members_one_owner ON "family_members" (family_id) WHERE role = 'OWNER';

-- ───── pairing ─────
ALTER TABLE "device_pairings"
  ADD CONSTRAINT pairing_attempts_range CHECK (failed_attempts BETWEEN 0 AND 20),
  ADD CONSTRAINT pairing_expiry_after_creation CHECK (expires_at > created_at);
-- an unused code hash can only exist once
CREATE UNIQUE INDEX device_pairings_active_code ON "device_pairings" (code_hash) WHERE used_at IS NULL;

-- ───── usage ─────
ALTER TABLE "application_usage"
  ADD CONSTRAINT usage_foreground_range CHECK (foreground_ms BETWEEN 0 AND 86400000),
  ADD CONSTRAINT usage_launch_nonneg CHECK (launch_count >= 0);

-- ───── limits ─────
ALTER TABLE "screen_time_limits"
  ADD CONSTRAINT limits_minutes_range CHECK (
    weekday_minutes BETWEEN 0 AND 1440 AND weekend_minutes BETWEEN 0 AND 1440),
  ADD CONSTRAINT limits_scope_target CHECK (
    (scope = 'DEVICE'   AND category_id IS NULL     AND package_name IS NULL) OR
    (scope = 'CATEGORY' AND category_id IS NOT NULL AND package_name IS NULL) OR
    (scope = 'APP'      AND category_id IS NULL     AND package_name IS NOT NULL));
CREATE UNIQUE INDEX limits_one_device_limit   ON "screen_time_limits" (child_id) WHERE scope = 'DEVICE';
CREATE UNIQUE INDEX limits_one_per_category   ON "screen_time_limits" (child_id, category_id) WHERE scope = 'CATEGORY';
CREATE UNIQUE INDEX limits_one_per_app        ON "screen_time_limits" (child_id, package_name) WHERE scope = 'APP';

ALTER TABLE "website_restrictions"
  ADD CONSTRAINT website_domain_shape CHECK (domain = lower(domain) AND domain !~ '[/:\s]' AND position('.' in domain) > 1);

ALTER TABLE "schedules"
  ADD CONSTRAINT schedules_days_mask CHECK (days_mask BETWEEN 1 AND 127),
  ADD CONSTRAINT schedules_minutes_range CHECK (
    start_minute BETWEEN 0 AND 1439 AND end_minute BETWEEN 0 AND 1439 AND start_minute <> end_minute);

-- ───── time requests and grants ─────
ALTER TABLE "additional_time_requests"
  ADD CONSTRAINT time_req_minutes CHECK (requested_minutes BETWEEN 1 AND 240),
  ADD CONSTRAINT time_req_granted CHECK (granted_minutes IS NULL OR granted_minutes BETWEEN 0 AND 240),
  ADD CONSTRAINT time_req_decided CHECK (
    status NOT IN ('APPROVED', 'DECLINED') OR (decided_at IS NOT NULL AND decided_by IS NOT NULL));
-- anti-spam: one open request per child
CREATE UNIQUE INDEX time_req_one_pending ON "additional_time_requests" (child_id) WHERE status = 'PENDING';

ALTER TABLE "time_grants"
  ADD CONSTRAINT time_grants_minutes CHECK (minutes BETWEEN 1 AND 480);

-- ───── commands ─────
ALTER TABLE "remote_commands"
  ADD CONSTRAINT cmd_expiry_after_creation CHECK (expires_at > created_at),
  ADD CONSTRAINT cmd_attempts_nonneg CHECK (attempts >= 0),
  ADD CONSTRAINT cmd_target_required CHECK (
    type NOT IN ('BLOCK_APPLICATION', 'UNBLOCK_APPLICATION') OR target_package IS NOT NULL),
  ADD CONSTRAINT cmd_terminal_has_completion CHECK (
    status NOT IN ('EXECUTED', 'FAILED', 'EXPIRED') OR completed_at IS NOT NULL);
-- fast "what is pending for this device" and "what needs expiring" lookups
CREATE INDEX cmd_open_by_device ON "remote_commands" (device_id, created_at)
  WHERE status IN ('PENDING', 'SENT', 'RECEIVED');
CREATE INDEX cmd_open_by_expiry ON "remote_commands" (expires_at)
  WHERE status IN ('PENDING', 'SENT', 'RECEIVED');

-- command state machine: forward-only, terminal states are final
CREATE FUNCTION fg_command_transition() RETURNS trigger AS $$
DECLARE
  old_rank int;
  new_rank int;
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF OLD.status IN ('EXECUTED', 'FAILED', 'EXPIRED') THEN
    RAISE EXCEPTION 'command % is %, status cannot change to %', OLD.id, OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  old_rank := CASE OLD.status WHEN 'PENDING' THEN 0 WHEN 'SENT' THEN 1 WHEN 'RECEIVED' THEN 2 END;
  new_rank := CASE NEW.status WHEN 'PENDING' THEN 0 WHEN 'SENT' THEN 1 WHEN 'RECEIVED' THEN 2 ELSE 3 END;
  IF new_rank < old_rank THEN
    RAISE EXCEPTION 'command % cannot move backwards from % to %', OLD.id, OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER remote_commands_transition BEFORE UPDATE OF status ON "remote_commands"
  FOR EACH ROW EXECUTE FUNCTION fg_command_transition();

-- ───── append-only logs ─────
CREATE FUNCTION fg_no_update() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER command_logs_no_update BEFORE UPDATE ON "command_execution_logs"
  FOR EACH ROW EXECUTE FUNCTION fg_no_update();
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION fg_no_update();

-- ───── notifications ─────
CREATE INDEX notifications_unread ON "notifications" (user_id) WHERE read_at IS NULL;

-- ───── reports ─────
ALTER TABLE "daily_reports"   ADD CONSTRAINT daily_total_nonneg   CHECK (total_ms >= 0);
ALTER TABLE "weekly_reports"  ADD CONSTRAINT weekly_total_nonneg  CHECK (total_ms >= 0);
ALTER TABLE "monthly_reports" ADD CONSTRAINT monthly_total_nonneg CHECK (total_ms >= 0);

-- ───── billing ─────
ALTER TABLE "subscription_plans"
  ADD CONSTRAINT plans_price_nonneg CHECK (price_cents >= 0),
  ADD CONSTRAINT plans_max_children CHECK (max_children BETWEEN 1 AND 100);
-- at most one live subscription per family
CREATE UNIQUE INDEX subscriptions_one_live ON "subscriptions" (family_id)
  WHERE status IN ('ACTIVE', 'TRIALING', 'PAST_DUE');
