/**
 * Additive durable-delivery schema. This never drops or rewrites attendance.
 */
export async function ensureBiometricDeliverySchema(
  connection: { query(sql: string): Promise<unknown> },
): Promise<void> {
  await connection.query(`
    CREATE TABLE IF NOT EXISTS biometric_delivery_outbox (
      id serial PRIMARY KEY,
      event_id integer NOT NULL REFERENCES biometric_events(id),
      destination text NOT NULL,
      target_url text NOT NULL,
      dedup_key text NOT NULL,
      payload jsonb NOT NULL,
      status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'sending', 'delivered')),
      attempts integer NOT NULL DEFAULT 0,
      next_attempt_at timestamptz NOT NULL DEFAULT now(),
      lease_until timestamptz,
      delivered_at timestamptz,
      last_error text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS biometric_delivery_event_destination
      ON biometric_delivery_outbox (event_id, destination);
    CREATE INDEX IF NOT EXISTS biometric_delivery_ready
      ON biometric_delivery_outbox (status, next_attempt_at, id);
  `);
}
