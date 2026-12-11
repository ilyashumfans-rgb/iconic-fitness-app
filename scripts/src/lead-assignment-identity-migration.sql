-- Add a stable staff account reference while retaining assigned_to for display
-- and for partner-owned assignments, which use a separate identity system.
ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS assigned_staff_id integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'leads_assigned_staff_id_staff_id_fk'
  ) THEN
    ALTER TABLE leads
      ADD CONSTRAINT leads_assigned_staff_id_staff_id_fk
      FOREIGN KEY (assigned_staff_id) REFERENCES staff(id) ON DELETE RESTRICT;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS leads_assigned_staff_id_idx
  ON leads (assigned_staff_id);

-- Backfill only unambiguous employee name/email matches. Partner enquiries keep
-- their independent partner-owner/partner-staff assignments.
WITH matches AS (
  SELECT l.id AS lead_id, min(s.id) AS staff_id
  FROM leads l
  JOIN staff s
    ON lower(trim(l.assigned_to)) IN (lower(trim(s.name)), lower(trim(s.email)))
  WHERE l.assigned_staff_id IS NULL
    AND trim(l.assigned_to) <> ''
    AND l.partner_enquiry IS NULL
  GROUP BY l.id
  HAVING count(DISTINCT s.id) = 1
)
UPDATE leads l
SET assigned_staff_id = matches.staff_id
FROM matches
WHERE l.id = matches.lead_id;
