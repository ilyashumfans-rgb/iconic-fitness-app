-- Add per-staff monthly sales targets.
-- Development applies this additive table directly; Publish carries the
-- Drizzle schema diff to the managed production database.
CREATE TABLE IF NOT EXISTS staff_sales_targets (
  id serial PRIMARY KEY,
  staff_id integer NOT NULL,
  month text NOT NULL,
  target_inr integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS staff_sales_targets_staff_month_unique
  ON staff_sales_targets (staff_id, month);
