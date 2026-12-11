-- Development-only additive migration for staff-aware biometric attendance.
-- Existing member mapping/event rows are preserved and remain member records.
-- Do not run against production without separate approval.

ALTER TABLE biometric_devices
  ADD COLUMN IF NOT EXISTS staff_attendance_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE biometric_mappings
  ADD COLUMN IF NOT EXISTS identity_type text NOT NULL DEFAULT 'member',
  ADD COLUMN IF NOT EXISTS staff_id integer,
  ADD COLUMN IF NOT EXISTS staff_name text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz,
  ADD COLUMN IF NOT EXISTS ended_at timestamptz;

ALTER TABLE biometric_mappings
  ALTER COLUMN user_id DROP NOT NULL,
  ALTER COLUMN member_name DROP NOT NULL,
  ALTER COLUMN member_reference DROP NOT NULL;

UPDATE biometric_mappings
SET created_at = valid_from
WHERE created_at IS NULL;

UPDATE biometric_mappings
SET ended_at = valid_to
WHERE ended_at IS NULL AND valid_to IS NOT NULL;

ALTER TABLE biometric_mappings
  ALTER COLUMN created_at SET DEFAULT now(),
  ALTER COLUMN created_at SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'biometric_mappings_staff_id_staff_id_fk'
  ) THEN
    ALTER TABLE biometric_mappings
      ADD CONSTRAINT biometric_mappings_staff_id_staff_id_fk
      FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'biometric_mapping_identity_check'
  ) THEN
    ALTER TABLE biometric_mappings
      ADD CONSTRAINT biometric_mapping_identity_check
      CHECK (
        (identity_type = 'member' AND user_id IS NOT NULL AND staff_id IS NULL
          AND member_name IS NOT NULL AND member_reference IS NOT NULL AND staff_name IS NULL)
        OR
        (identity_type = 'staff' AND user_id IS NULL AND staff_id IS NOT NULL
          AND member_name IS NULL AND member_reference IS NULL AND staff_name IS NOT NULL)
      );
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS biometric_staff_events (
  id serial PRIMARY KEY,
  device_id integer NOT NULL
    CONSTRAINT biometric_staff_events_device_id_biometric_devices_id_fk
    REFERENCES biometric_devices(id),
  gym_id integer NOT NULL,
  device_code text NOT NULL,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  direction text NOT NULL,
  punch_code text NOT NULL,
  verification_method text,
  dedup_key text NOT NULL,
  mapping_id integer
    CONSTRAINT biometric_staff_events_mapping_id_biometric_mappings_id_fk
    REFERENCES biometric_mappings(id) ON DELETE RESTRICT,
  staff_id integer
    CONSTRAINT biometric_staff_events_staff_id_staff_id_fk
    REFERENCES staff(id) ON DELETE RESTRICT,
  staff_name text,
  CONSTRAINT biometric_staff_events_identity_check CHECK (
    (mapping_id IS NULL AND staff_id IS NULL AND staff_name IS NULL)
    OR
    (mapping_id IS NOT NULL AND staff_id IS NOT NULL AND staff_name IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS biometric_staff_events_dedup
  ON biometric_staff_events (dedup_key);
CREATE INDEX IF NOT EXISTS biometric_staff_events_branch_time
  ON biometric_staff_events (gym_id, occurred_at);
CREATE INDEX IF NOT EXISTS biometric_staff_events_device_time
  ON biometric_staff_events (device_id, occurred_at);
CREATE INDEX IF NOT EXISTS biometric_staff_events_unmapped
  ON biometric_staff_events (device_id, occurred_at)
  WHERE staff_id IS NULL;

CREATE TABLE IF NOT EXISTS biometric_staff_mapping_audit (
  id serial PRIMARY KEY,
  device_id integer NOT NULL
    CONSTRAINT biometric_staff_mapping_audit_device_id_biometric_devices_id_fk
    REFERENCES biometric_devices(id),
  device_code text NOT NULL,
  action text NOT NULL
    CONSTRAINT biometric_staff_mapping_audit_action_check
    CHECK (action IN ('created', 'changed', 'deactivated')),
  actor_admin_id integer NOT NULL,
  actor_admin_name text NOT NULL,
  previous_staff_id integer,
  previous_staff_name text,
  new_staff_id integer,
  new_staff_name text,
  effective_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS biometric_staff_mapping_audit_device_time
  ON biometric_staff_mapping_audit (device_id, recorded_at, id);
