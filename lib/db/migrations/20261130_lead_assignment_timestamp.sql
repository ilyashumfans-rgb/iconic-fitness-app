-- Track the latest active assignment event. Leave existing rows NULL so they
-- are not incorrectly counted as newly assigned without historical evidence.
ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS assigned_at timestamptz;

CREATE INDEX IF NOT EXISTS leads_assigned_at_idx
  ON leads (assigned_at);
