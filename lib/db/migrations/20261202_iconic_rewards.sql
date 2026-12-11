-- Additive development schema for ICONIC REWARDS. Production receives this
-- change through the Replit Publish schema diff; never run this against prod.

ALTER TABLE package_bookings
  ADD COLUMN IF NOT EXISTS iconic_reward_points_redeemed integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS iconic_reward_discount_inr integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS iconic_rewards_accounts (
  user_id integer PRIMARY KEY,
  referral_code text NOT NULL,
  points_debt integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS iconic_rewards_accounts_code_unique
  ON iconic_rewards_accounts (referral_code);

CREATE TABLE IF NOT EXISTS iconic_rewards_referrals (
  id serial PRIMARY KEY,
  referrer_user_id integer NOT NULL,
  referred_user_id integer NOT NULL,
  referral_code text NOT NULL,
  status text NOT NULL DEFAULT 'registered',
  review_status text NOT NULL DEFAULT 'pending',
  suspicious_reason text NOT NULL DEFAULT '',
  source_type text NOT NULL DEFAULT '',
  purchase_id integer NOT NULL DEFAULT 0,
  gym_id integer NOT NULL DEFAULT 0,
  amount_inr integer NOT NULL DEFAULT 0,
  paid_at timestamptz,
  eligible_at timestamptz,
  reviewed_by_admin_id integer,
  review_note text NOT NULL DEFAULT '',
  reversal_reason text NOT NULL DEFAULT '',
  registered_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS iconic_rewards_referrals_referred_user_unique
  ON iconic_rewards_referrals (referred_user_id);
CREATE UNIQUE INDEX IF NOT EXISTS iconic_rewards_referrals_purchase_unique
  ON iconic_rewards_referrals (source_type, purchase_id)
  WHERE source_type <> '' AND purchase_id > 0;
CREATE INDEX IF NOT EXISTS iconic_rewards_referrals_referrer_status_idx
  ON iconic_rewards_referrals (referrer_user_id, status);
CREATE INDEX IF NOT EXISTS iconic_rewards_referrals_eligible_idx
  ON iconic_rewards_referrals (status, eligible_at);

CREATE TABLE IF NOT EXISTS iconic_rewards_credit_lots (
  id serial PRIMARY KEY,
  user_id integer NOT NULL,
  source_type text NOT NULL,
  source_id text NOT NULL,
  referral_id integer NOT NULL DEFAULT 0,
  milestone_count integer NOT NULL DEFAULT 0,
  points integer NOT NULL,
  remaining_points integer NOT NULL,
  debt_offset_points integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active',
  credited_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS iconic_rewards_credit_source_unique
  ON iconic_rewards_credit_lots (source_type, source_id);
CREATE INDEX IF NOT EXISTS iconic_rewards_credit_user_expiry_idx
  ON iconic_rewards_credit_lots (user_id, status, expires_at);

CREATE TABLE IF NOT EXISTS iconic_rewards_ledger (
  id serial PRIMARY KEY,
  user_id integer NOT NULL,
  kind text NOT NULL,
  points_delta integer NOT NULL,
  reference_type text NOT NULL DEFAULT '',
  reference_id text NOT NULL DEFAULT '',
  referral_id integer NOT NULL DEFAULT 0,
  actor_admin_id integer,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS iconic_rewards_ledger_reference_unique
  ON iconic_rewards_ledger (reference_type, reference_id)
  WHERE reference_type <> '' AND reference_id <> '';
CREATE INDEX IF NOT EXISTS iconic_rewards_ledger_user_created_idx
  ON iconic_rewards_ledger (user_id, created_at);

CREATE TABLE IF NOT EXISTS iconic_rewards_redemptions (
  id serial PRIMARY KEY,
  user_id integer NOT NULL,
  purchase_type text NOT NULL,
  purchase_id integer NOT NULL,
  points integer NOT NULL,
  amount_inr integer NOT NULL,
  status text NOT NULL DEFAULT 'reserved',
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS iconic_rewards_redemption_purchase_unique
  ON iconic_rewards_redemptions (purchase_type, purchase_id);
CREATE INDEX IF NOT EXISTS iconic_rewards_redemption_user_status_idx
  ON iconic_rewards_redemptions (user_id, status);

CREATE TABLE IF NOT EXISTS iconic_rewards_redemption_allocations (
  id serial PRIMARY KEY,
  redemption_id integer NOT NULL,
  credit_lot_id integer NOT NULL,
  points integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS iconic_rewards_redemption_lot_unique
  ON iconic_rewards_redemption_allocations (redemption_id, credit_lot_id);

CREATE TABLE IF NOT EXISTS iconic_rewards_gifts (
  id serial PRIMARY KEY,
  milestone_count integer NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  inventory integer NOT NULL DEFAULT 0,
  cost_inr integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  updated_by_admin_id integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS iconic_rewards_gifts_milestone_unique
  ON iconic_rewards_gifts (milestone_count);

CREATE TABLE IF NOT EXISTS iconic_rewards_gift_claims (
  id serial PRIMARY KEY,
  user_id integer NOT NULL,
  gift_id integer NOT NULL,
  milestone_count integer NOT NULL,
  gym_id integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'unlocked',
  cost_inr integer NOT NULL DEFAULT 0,
  claimed_at timestamptz,
  ready_at timestamptz,
  collected_at timestamptz,
  acknowledged_by_admin_id integer,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS iconic_rewards_gift_claim_milestone_unique
  ON iconic_rewards_gift_claims (user_id, milestone_count);
CREATE INDEX IF NOT EXISTS iconic_rewards_gift_claim_status_idx
  ON iconic_rewards_gift_claims (status, gym_id);

CREATE TABLE IF NOT EXISTS iconic_rewards_adjustments (
  id serial PRIMARY KEY,
  user_id integer NOT NULL,
  points_delta integer NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  requested_by_admin_id integer NOT NULL,
  approved_by_admin_id integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE INDEX IF NOT EXISTS iconic_rewards_adjustments_status_idx
  ON iconic_rewards_adjustments (status, created_at);
