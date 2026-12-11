BEGIN;
CREATE TABLE IF NOT EXISTS biometric_mappings (
 id serial PRIMARY KEY,
 device_id integer NOT NULL REFERENCES biometric_devices(id),
 gym_id integer NOT NULL,
 member_code text NOT NULL,
 user_id integer NOT NULL,
 member_name text NOT NULL,
 member_reference text NOT NULL,
 valid_from timestamptz NOT NULL,
 valid_to timestamptz,
 created_by integer NOT NULL,
 ended_by integer
);
CREATE UNIQUE INDEX IF NOT EXISTS biometric_mapping_active ON biometric_mappings(device_id, member_code) WHERE valid_to IS NULL;
CREATE INDEX IF NOT EXISTS biometric_mapping_lookup ON biometric_mappings(device_id, member_code, valid_from);
ALTER TABLE biometric_events
 ADD COLUMN IF NOT EXISTS mapping_id integer REFERENCES biometric_mappings(id),
 ADD COLUMN IF NOT EXISTS matched_user_id integer,
 ADD COLUMN IF NOT EXISTS matched_member_name text,
 ADD COLUMN IF NOT EXISTS matched_member_reference text;
COMMIT;
