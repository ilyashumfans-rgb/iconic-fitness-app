-- Add staff-specific employee codes and incentive rates.
-- Development applies these additive columns/index directly; Publish carries
-- the Drizzle schema diff to the managed production database.
ALTER TABLE staff
  ADD COLUMN IF NOT EXISTS employee_code text;

ALTER TABLE staff
  ADD COLUMN IF NOT EXISTS incentive_rate_pct integer;

CREATE UNIQUE INDEX IF NOT EXISTS staff_employee_code_unique
  ON staff (employee_code)
  WHERE employee_code IS NOT NULL;
