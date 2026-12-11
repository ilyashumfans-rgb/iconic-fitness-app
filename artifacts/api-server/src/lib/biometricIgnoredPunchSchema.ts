/**
 * Additive device schema migration for cutoff-change history and date summaries.
 * Ignored punches retain stable hashes and device-level date bounds, never raw attendance.
 */
export async function ensureBiometricIgnoredPunchSchema(connection: { query(sql: string): Promise<unknown> }): Promise<void> {
  await connection.query(`
    ALTER TABLE biometric_devices
      ADD COLUMN IF NOT EXISTS import_from_date date,
      ADD COLUMN IF NOT EXISTS ignored_punch_count integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS earliest_ignored_punch_date date,
      ADD COLUMN IF NOT EXISTS latest_ignored_punch_date date;
    CREATE TABLE IF NOT EXISTS biometric_ignored_punches (
      id serial PRIMARY KEY,
      device_id integer NOT NULL REFERENCES biometric_devices(id),
      dedup_key text NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS biometric_ignored_punches_dedup
      ON biometric_ignored_punches (dedup_key);
    CREATE INDEX IF NOT EXISTS biometric_ignored_punches_device
      ON biometric_ignored_punches (device_id);
    CREATE TABLE IF NOT EXISTS biometric_device_cutoff_history (
      id serial PRIMARY KEY,
      device_id integer NOT NULL REFERENCES biometric_devices(id),
      previous_import_from_date date,
      import_from_date date,
      changed_by_admin_id integer NOT NULL,
      changed_by_admin_name text NOT NULL,
      changed_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS biometric_device_cutoff_history_device_time
      ON biometric_device_cutoff_history (device_id, changed_at, id);
    CREATE TABLE IF NOT EXISTS biometric_device_all_history_approvals (
      id serial PRIMARY KEY,
      device_id integer NOT NULL REFERENCES biometric_devices(id),
      approved_by_admin_id integer NOT NULL,
      approved_by_admin_name text NOT NULL,
      approved_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS biometric_device_all_history_approvals_device
      ON biometric_device_all_history_approvals (device_id);
    CREATE INDEX IF NOT EXISTS biometric_device_all_history_approvals_time
      ON biometric_device_all_history_approvals (approved_at, id);
    CREATE TABLE IF NOT EXISTS biometric_overlap_reviews (
      id serial PRIMARY KEY,
      gym_id integer NOT NULL,
      review_date date NOT NULL,
      user_id integer NOT NULL,
      decision text NOT NULL CHECK (decision IN ('duplicate', 'separate', 'follow_up')),
      note text NOT NULL DEFAULT '',
      reviewed_by_admin_id integer NOT NULL,
      reviewed_by_admin_name text NOT NULL,
      reviewed_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS biometric_overlap_reviews_candidate_time
      ON biometric_overlap_reviews (gym_id, review_date, user_id, reviewed_at, id);
  `);
}
