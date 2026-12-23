-- Additive development schema for the admin-only AI 360 preview.
-- Production receives these tables through the Replit Publish schema diff.
CREATE TABLE IF NOT EXISTS ai360_pilot_events (
  id bigserial PRIMARY KEY,
  gym_id integer NOT NULL CONSTRAINT ai360_pilot_events_gym_check CHECK (gym_id IN (15, 20)),
  event_type text NOT NULL,
  dedupe_key text NOT NULL,
  actor_admin_id integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS ai360_pilot_events_gym_event_dedupe_unique
  ON ai360_pilot_events (gym_id, event_type, dedupe_key);
CREATE INDEX IF NOT EXISTS ai360_pilot_events_gym_created_idx
  ON ai360_pilot_events (gym_id, created_at);

CREATE TABLE IF NOT EXISTS ai360_pilot_slot_holds (
  id bigserial PRIMARY KEY,
  gym_id integer NOT NULL CONSTRAINT ai360_pilot_slot_holds_gym_check CHECK (gym_id IN (15, 20)),
  service text NOT NULL CONSTRAINT ai360_pilot_slot_holds_service_check CHECK (service IN ('consultation', 'trial')),
  slot_start timestamptz NOT NULL,
  fixture_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS ai360_pilot_slot_holds_gym_slot_unique
  ON ai360_pilot_slot_holds (gym_id, slot_start);
