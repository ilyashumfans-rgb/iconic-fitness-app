import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const iconicRewardsAccountsTable = pgTable(
  "iconic_rewards_accounts",
  {
    userId: integer("user_id").primaryKey(),
    referralCode: text("referral_code").notNull(),
    pointsDebt: integer("points_debt").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("iconic_rewards_accounts_code_unique").on(t.referralCode)],
);

export const iconicRewardsReferralsTable = pgTable(
  "iconic_rewards_referrals",
  {
    id: serial("id").primaryKey(),
    referrerUserId: integer("referrer_user_id").notNull(),
    referredUserId: integer("referred_user_id").notNull(),
    referralCode: text("referral_code").notNull(),
    status: text("status").notNull().default("registered"),
    reviewStatus: text("review_status").notNull().default("pending"),
    suspiciousReason: text("suspicious_reason").notNull().default(""),
    sourceType: text("source_type").notNull().default(""),
    purchaseId: integer("purchase_id").notNull().default(0),
    gymId: integer("gym_id").notNull().default(0),
    amountInr: integer("amount_inr").notNull().default(0),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    eligibleAt: timestamp("eligible_at", { withTimezone: true }),
    reviewedByAdminId: integer("reviewed_by_admin_id"),
    reviewNote: text("review_note").notNull().default(""),
    reversalReason: text("reversal_reason").notNull().default(""),
    registeredAt: timestamp("registered_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("iconic_rewards_referrals_referred_user_unique").on(t.referredUserId),
    uniqueIndex("iconic_rewards_referrals_purchase_unique")
      .on(t.sourceType, t.purchaseId)
      .where(sql`${t.sourceType} <> '' AND ${t.purchaseId} > 0`),
    index("iconic_rewards_referrals_referrer_status_idx").on(t.referrerUserId, t.status),
    index("iconic_rewards_referrals_eligible_idx").on(t.status, t.eligibleAt),
  ],
);

export const iconicRewardsCreditLotsTable = pgTable(
  "iconic_rewards_credit_lots",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull(),
    sourceType: text("source_type").notNull(),
    sourceId: text("source_id").notNull(),
    referralId: integer("referral_id").notNull().default(0),
    milestoneCount: integer("milestone_count").notNull().default(0),
    points: integer("points").notNull(),
    remainingPoints: integer("remaining_points").notNull(),
    debtOffsetPoints: integer("debt_offset_points").notNull().default(0),
    status: text("status").notNull().default("active"),
    creditedAt: timestamp("credited_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("iconic_rewards_credit_source_unique").on(t.sourceType, t.sourceId),
    index("iconic_rewards_credit_user_expiry_idx").on(t.userId, t.status, t.expiresAt),
  ],
);

export const iconicRewardsLedgerTable = pgTable(
  "iconic_rewards_ledger",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull(),
    kind: text("kind").notNull(),
    pointsDelta: integer("points_delta").notNull(),
    referenceType: text("reference_type").notNull().default(""),
    referenceId: text("reference_id").notNull().default(""),
    referralId: integer("referral_id").notNull().default(0),
    actorAdminId: integer("actor_admin_id"),
    note: text("note").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("iconic_rewards_ledger_reference_unique")
      .on(t.referenceType, t.referenceId)
      .where(sql`${t.referenceType} <> '' AND ${t.referenceId} <> ''`),
    index("iconic_rewards_ledger_user_created_idx").on(t.userId, t.createdAt),
  ],
);

export const iconicRewardsRedemptionsTable = pgTable(
  "iconic_rewards_redemptions",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull(),
    purchaseType: text("purchase_type").notNull(),
    purchaseId: integer("purchase_id").notNull(),
    points: integer("points").notNull(),
    amountInr: integer("amount_inr").notNull(),
    status: text("status").notNull().default("reserved"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    settledAt: timestamp("settled_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("iconic_rewards_redemption_purchase_unique").on(t.purchaseType, t.purchaseId),
    index("iconic_rewards_redemption_user_status_idx").on(t.userId, t.status),
  ],
);

export const iconicRewardsRedemptionAllocationsTable = pgTable(
  "iconic_rewards_redemption_allocations",
  {
    id: serial("id").primaryKey(),
    redemptionId: integer("redemption_id").notNull(),
    creditLotId: integer("credit_lot_id").notNull(),
    points: integer("points").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("iconic_rewards_redemption_lot_unique").on(t.redemptionId, t.creditLotId),
  ],
);

export const iconicRewardsGiftsTable = pgTable(
  "iconic_rewards_gifts",
  {
    id: serial("id").primaryKey(),
    milestoneCount: integer("milestone_count").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    inventory: integer("inventory").notNull().default(0),
    costInr: integer("cost_inr").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    updatedByAdminId: integer("updated_by_admin_id"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("iconic_rewards_gifts_milestone_unique").on(t.milestoneCount)],
);

export const iconicRewardsGiftClaimsTable = pgTable(
  "iconic_rewards_gift_claims",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull(),
    giftId: integer("gift_id").notNull(),
    milestoneCount: integer("milestone_count").notNull(),
    gymId: integer("gym_id").notNull().default(0),
    status: text("status").notNull().default("unlocked"),
    costInr: integer("cost_inr").notNull().default(0),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    readyAt: timestamp("ready_at", { withTimezone: true }),
    collectedAt: timestamp("collected_at", { withTimezone: true }),
    acknowledgedByAdminId: integer("acknowledged_by_admin_id"),
    note: text("note").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("iconic_rewards_gift_claim_milestone_unique").on(t.userId, t.milestoneCount),
    index("iconic_rewards_gift_claim_status_idx").on(t.status, t.gymId),
  ],
);

export const iconicRewardsAdjustmentsTable = pgTable(
  "iconic_rewards_adjustments",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull(),
    pointsDelta: integer("points_delta").notNull(),
    reason: text("reason").notNull(),
    status: text("status").notNull().default("pending"),
    requestedByAdminId: integer("requested_by_admin_id").notNull(),
    approvedByAdminId: integer("approved_by_admin_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [index("iconic_rewards_adjustments_status_idx").on(t.status, t.createdAt)],
);
