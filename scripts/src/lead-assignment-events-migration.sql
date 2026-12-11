CREATE TABLE IF NOT EXISTS lead_assignment_events (
  id serial PRIMARY KEY,
  lead_id integer NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  from_assignee_type text,
  from_assignee_id integer,
  from_assignee_name text,
  to_assignee_type text,
  to_assignee_id integer,
  to_assignee_name text,
  actor_type text NOT NULL,
  actor_id integer,
  actor_name text NOT NULL DEFAULT '',
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS lead_assignment_events_lead_time_idx
  ON lead_assignment_events (lead_id, occurred_at, id);

-- Preserve the best-known active assignment when history tracking is enabled.
-- Older handoffs cannot be reconstructed from the current lead row.
INSERT INTO lead_assignment_events (
  lead_id,
  event_type,
  to_assignee_type,
  to_assignee_id,
  to_assignee_name,
  actor_type,
  actor_name,
  occurred_at
)
SELECT
  l.id,
  'baseline',
  CASE
    WHEN l.partner_enquiry->>'assignee' = 'owner' THEN 'partner'
    WHEN l.partner_enquiry->>'assignee' ~ '^staff:[1-9][0-9]*$' THEN 'partner_staff'
    WHEN l.assigned_staff_id IS NOT NULL THEN 'central_staff'
    ELSE 'legacy_staff'
  END,
  CASE
    WHEN l.partner_enquiry->>'assignee' ~ '^staff:[1-9][0-9]*$'
      THEN split_part(l.partner_enquiry->>'assignee', ':', 2)::integer
    ELSE l.assigned_staff_id
  END,
  l.assigned_to,
  'system',
  'Existing assignment at history rollout; earlier handoffs are unavailable',
  now()
FROM leads l
WHERE btrim(l.assigned_to) <> ''
  AND NOT EXISTS (
    SELECT 1
    FROM lead_assignment_events e
    WHERE e.lead_id = l.id
      AND e.event_type = 'baseline'
  );
