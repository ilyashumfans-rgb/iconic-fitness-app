-- Development schema setup for admin-configured monthly branch sales targets.
-- Publish carries this additive table from the development schema to production.
CREATE TABLE IF NOT EXISTS branch_sales_targets (
  id serial PRIMARY KEY,
  gym_id integer NOT NULL,
  month text NOT NULL,
  target_inr integer NOT NULL,
  incentive_rate_pct integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS branch_sales_targets_gym_month_unique
  ON branch_sales_targets (gym_id, month);
