-- Additive development schema for the production-safe AI 360 operational monitor.
-- Production receives these tables through the Replit Publish schema diff.
CREATE TABLE IF NOT EXISTS ai360_operational_pilot_controls (
  gym_id integer PRIMARY KEY CONSTRAINT ai360_operational_controls_gym_check CHECK (gym_id IN (15, 20)),
  monitoring_enabled boolean NOT NULL DEFAULT true,
  outreach_enabled boolean NOT NULL DEFAULT false,
  emergency_stopped boolean NOT NULL DEFAULT true,
  activated_at timestamptz,
  updated_by_admin_id integer,
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_heartbeat_at timestamptz,
  last_scan_at timestamptz,
  last_error text NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS ai360_operational_pilot_queue (
  id bigserial PRIMARY KEY,
  gym_id integer NOT NULL CONSTRAINT ai360_operational_queue_gym_check CHECK (gym_id IN (15, 20)),
  agent_id text NOT NULL CONSTRAINT ai360_operational_queue_agent_check
    CHECK (agent_id IN ('ai_head', 'sales', 'renewal', 'dues', 'telecaller')),
  source_type text NOT NULL,
  source_id text NOT NULL,
  event_key text NOT NULL,
  status text NOT NULL DEFAULT 'blocked'
    CONSTRAINT ai360_operational_queue_status_check CHECK (status IN ('dry_run', 'blocked', 'skipped')),
  detail text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ai360_operational_queue_event_unique
  ON ai360_operational_pilot_queue (event_key);
CREATE INDEX IF NOT EXISTS ai360_operational_queue_branch_time_idx
  ON ai360_operational_pilot_queue (gym_id, created_at);

CREATE TABLE IF NOT EXISTS ai360_operational_pilot_audit (
  id bigserial PRIMARY KEY,
  gym_id integer NOT NULL CONSTRAINT ai360_operational_audit_gym_check CHECK (gym_id IN (15, 20)),
  event_type text NOT NULL,
  actor_type text NOT NULL,
  actor_admin_id integer,
  detail text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai360_operational_audit_branch_time_idx
  ON ai360_operational_pilot_audit (gym_id, created_at);
