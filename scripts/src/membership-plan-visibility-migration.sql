-- Development-only additive change for admin-managed plan visibility.
-- Existing plans stay visible online; CRM visibility is opt-in per branch.
ALTER TABLE memberships
  ADD COLUMN IF NOT EXISTS show_online boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS crm_gym_ids integer[] NOT NULL DEFAULT '{}';
