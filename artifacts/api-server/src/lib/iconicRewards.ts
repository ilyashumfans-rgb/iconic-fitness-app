import { randomInt } from "node:crypto";
import {
  and,
  desc,
  eq,
  inArray,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  db,
  gymsTable,
  iconicRewardsAccountsTable,
  iconicRewardsAdjustmentsTable,
  iconicRewardsCreditLotsTable,
  iconicRewardsGiftClaimsTable,
  iconicRewardsGiftsTable,
  iconicRewardsLedgerTable,
  iconicRewardsRedemptionAllocationsTable,
  iconicRewardsRedemptionsTable,
  iconicRewardsReferralsTable,
  notificationsTable,
  packageBookingsTable,
  userMembershipsTable,
  usersTable,
} from "@workspace/db";
import {
  addCalendarMonths,
  ICONIC_REWARD_EXPIRY_MONTHS,
  ICONIC_REWARD_MILESTONE_TOTALS,
  ICONIC_REWARD_MILESTONES,
  ICONIC_REWARDS_PER_REFERRAL,
  milestoneBonusPoints,
  nextReferralMilestone,
  quoteIconicRewardsRedemption,
  tierForReferralCount,
} from "./iconicRewardsRules";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export class IconicRewardsError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "IconicRewardsError";
  }
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const DEFAULT_GIFTS = [
  { milestoneCount: 10, name: "T-shirt or shaker", description: "Choose a branded T-shirt or shaker." },
  { milestoneCount: 20, name: "Premium gym bag", description: "Premium Iconic Fitness gym bag." },
  { milestoneCount: 30, name: "Fitness accessory", description: "A fitness accessory selected by the branch." },
  { milestoneCount: 50, name: "Wireless headphones", description: "Wireless headphones." },
  { milestoneCount: 75, name: "Premium travel gift", description: "A premium travel gift." },
  { milestoneCount: 100, name: "Iconic Ambassador trophy", description: "Iconic Ambassador trophy." },
] as const;

function randomCode(): string {
  let value = "";
  for (let index = 0; index < 8; index += 1) {
    value += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return `IR-${value}`;
}

function isUniqueViolation(error: unknown): boolean {
  const candidate = error as { code?: string; cause?: { code?: string } } | null;
  return candidate?.code === "23505" || candidate?.cause?.code === "23505";
}

function normalizeMobile(value: string): string {
  return value.replace(/\D/g, "").slice(-10);
}

async function safeNotify(
  userId: number,
  title: string,
  body: string,
  batchId: string,
): Promise<void> {
  try {
    const [existing] = await db
      .select({ id: notificationsTable.id })
      .from(notificationsTable)
      .where(
        and(
          eq(notificationsTable.recipientType, "user"),
          eq(notificationsTable.recipientId, userId),
          eq(notificationsTable.batchId, batchId),
        ),
      )
      .limit(1);
    if (existing) return;
    await db.insert(notificationsTable).values({
      recipientType: "user",
      recipientId: userId,
      title,
      body,
      link: "/refer",
      batchId,
    });
  } catch {
    // Notifications are a secondary effect and must not block a payment or
    // rewards ledger write.
  }
}

export async function ensureIconicRewardsAccount(userId: number) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const [existing] = await db
      .select()
      .from(iconicRewardsAccountsTable)
      .where(eq(iconicRewardsAccountsTable.userId, userId))
      .limit(1);
    if (existing) return existing;
    try {
      const [created] = await db
        .insert(iconicRewardsAccountsTable)
        .values({ userId, referralCode: randomCode() })
        .onConflictDoNothing({ target: iconicRewardsAccountsTable.userId })
        .returning();
      if (created) return created;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
  const [after] = await db
    .select()
    .from(iconicRewardsAccountsTable)
    .where(eq(iconicRewardsAccountsTable.userId, userId))
    .limit(1);
  if (!after) throw new Error("Could not create Iconic Rewards account");
  return after;
}

async function lockAccount(tx: Tx, userId: number) {
  const [account] = await tx
    .select()
    .from(iconicRewardsAccountsTable)
    .where(eq(iconicRewardsAccountsTable.userId, userId))
    .for("update");
  if (!account) throw new Error("Iconic Rewards account is unavailable");
  return account;
}

async function ensureDefaultGiftCatalog(): Promise<void> {
  for (const gift of DEFAULT_GIFTS) {
    await db
      .insert(iconicRewardsGiftsTable)
      .values({
        milestoneCount: gift.milestoneCount,
        name: gift.name,
        description: gift.description,
        inventory: 0,
        costInr: 0,
        isActive: true,
      })
      .onConflictDoNothing({ target: iconicRewardsGiftsTable.milestoneCount });
  }
}

async function ensureGiftClaims(userId: number, qualifiedCount: number): Promise<void> {
  if (qualifiedCount < 10) return;
  await ensureDefaultGiftCatalog();
  const gifts = await db.select().from(iconicRewardsGiftsTable);
  const eligible = gifts.filter((gift) => gift.milestoneCount <= qualifiedCount);
  for (const gift of eligible) {
    await db
      .insert(iconicRewardsGiftClaimsTable)
      .values({
        userId,
        giftId: gift.id,
        milestoneCount: gift.milestoneCount,
        status: "unlocked",
        costInr: gift.costInr,
      })
      .onConflictDoNothing({
        target: [
          iconicRewardsGiftClaimsTable.userId,
          iconicRewardsGiftClaimsTable.milestoneCount,
        ],
      });
  }
}

async function grantCredit(
  tx: Tx,
  opts: {
    userId: number;
    sourceType: string;
    sourceId: string;
    points: number;
    referralId?: number;
    milestoneCount?: number;
    actorAdminId?: number | null;
    note: string;
    now?: Date;
  },
): Promise<boolean> {
  const points = Math.floor(opts.points);
  if (points <= 0) return false;
  await lockAccount(tx, opts.userId);
  const [existing] = await tx
    .select({ id: iconicRewardsCreditLotsTable.id })
    .from(iconicRewardsCreditLotsTable)
    .where(
      and(
        eq(iconicRewardsCreditLotsTable.sourceType, opts.sourceType),
        eq(iconicRewardsCreditLotsTable.sourceId, opts.sourceId),
      ),
    )
    .limit(1);
  if (existing) return false;

  const [account] = await tx
    .select()
    .from(iconicRewardsAccountsTable)
    .where(eq(iconicRewardsAccountsTable.userId, opts.userId));
  if (!account) throw new Error("Iconic Rewards account is unavailable");
  const now = opts.now ?? new Date();
  const debtOffsetPoints = Math.min(points, account.pointsDebt);
  const remainingPoints = points - debtOffsetPoints;
  const [lot] = await tx
    .insert(iconicRewardsCreditLotsTable)
    .values({
      userId: opts.userId,
      sourceType: opts.sourceType,
      sourceId: opts.sourceId,
      referralId: opts.referralId ?? 0,
      milestoneCount: opts.milestoneCount ?? 0,
      points,
      remainingPoints,
      debtOffsetPoints,
      expiresAt: addCalendarMonths(now, ICONIC_REWARD_EXPIRY_MONTHS),
      creditedAt: now,
      status: "active",
    })
    .onConflictDoNothing({
      target: [
        iconicRewardsCreditLotsTable.sourceType,
        iconicRewardsCreditLotsTable.sourceId,
      ],
    })
    .returning();
  if (!lot) return false;

  if (debtOffsetPoints > 0) {
    await tx
      .update(iconicRewardsAccountsTable)
      .set({ pointsDebt: sql`${iconicRewardsAccountsTable.pointsDebt} - ${debtOffsetPoints}`, updatedAt: now })
      .where(eq(iconicRewardsAccountsTable.userId, opts.userId));
  }
  await tx.insert(iconicRewardsLedgerTable).values({
    userId: opts.userId,
    kind: "credit",
    pointsDelta: points,
    referenceType: `credit:${opts.sourceType}`,
    referenceId: opts.sourceId,
    referralId: opts.referralId ?? 0,
    actorAdminId: opts.actorAdminId ?? null,
    note: opts.note,
    createdAt: now,
  });
  if (debtOffsetPoints > 0) {
    await tx.insert(iconicRewardsLedgerTable).values({
      userId: opts.userId,
      kind: "debt_recovery",
      pointsDelta: -debtOffsetPoints,
      referenceType: `debt:${opts.sourceType}`,
      referenceId: opts.sourceId,
      referralId: opts.referralId ?? 0,
      actorAdminId: opts.actorAdminId ?? null,
      note: "Reward credit applied to prior reversed points",
      createdAt: now,
    });
  }
  return true;
}

async function expireDueLotsInTransaction(
  tx: Tx,
  userId: number,
  now: Date,
): Promise<number> {
  const lots = await tx
    .select()
    .from(iconicRewardsCreditLotsTable)
    .where(
      and(
        eq(iconicRewardsCreditLotsTable.userId, userId),
        eq(iconicRewardsCreditLotsTable.status, "active"),
        lte(iconicRewardsCreditLotsTable.expiresAt, now),
      ),
    )
    .for("update");
  let expired = 0;
  for (const lot of lots) {
    const amount = Math.max(0, lot.remainingPoints);
    await tx
      .update(iconicRewardsCreditLotsTable)
      .set({ remainingPoints: 0, status: "expired" })
      .where(eq(iconicRewardsCreditLotsTable.id, lot.id));
    if (amount > 0) {
      await tx.insert(iconicRewardsLedgerTable).values({
        userId,
        kind: "expiry",
        pointsDelta: -amount,
        referenceType: "expiry",
        referenceId: String(lot.id),
        referralId: lot.referralId,
        note: "Iconic Rewards credit expired",
        createdAt: now,
      }).onConflictDoNothing();
      expired += amount;
    }
  }
  return expired;
}

export async function expireDueIconicRewardLots(userId: number): Promise<void> {
  await ensureIconicRewardsAccount(userId);
  await db.transaction(async (tx) => {
    await lockAccount(tx, userId);
    await expireDueLotsInTransaction(tx, userId, new Date());
  });
}

export async function ensureIconicRewardExpiryReminders(userId: number): Promise<void> {
  try {
    await ensureIconicRewardsAccount(userId);
    await expireDueIconicRewardLots(userId);
    const now = new Date();
    const lots = await db
      .select()
      .from(iconicRewardsCreditLotsTable)
      .where(
        and(
          eq(iconicRewardsCreditLotsTable.userId, userId),
          eq(iconicRewardsCreditLotsTable.status, "active"),
          sql`${iconicRewardsCreditLotsTable.remainingPoints} > 0`,
        ),
      );
    for (const lot of lots) {
      const daysRemaining = Math.ceil(
        (lot.expiresAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000),
      );
      for (const threshold of [30, 7] as const) {
        if (daysRemaining < 0 || daysRemaining > threshold) continue;
        const referenceId = `${lot.id}:${threshold}`;
        const [alreadySent] = await db
          .select({ id: iconicRewardsLedgerTable.id })
          .from(iconicRewardsLedgerTable)
          .where(
            and(
              eq(iconicRewardsLedgerTable.referenceType, "expiry_reminder"),
              eq(iconicRewardsLedgerTable.referenceId, referenceId),
            ),
          )
          .limit(1);
        if (alreadySent) continue;
        await db.insert(iconicRewardsLedgerTable).values({
          userId,
          kind: `expiry_reminder_${threshold}`,
          pointsDelta: 0,
          referenceType: "expiry_reminder",
          referenceId,
          note: `Expiry reminder ${threshold} days before expiry`,
        }).onConflictDoNothing();
        await safeNotify(
          userId,
          "Iconic Rewards expiring soon",
          `${lot.remainingPoints.toLocaleString("en-IN")} points expire on ${lot.expiresAt.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}.`,
          `iconic-reward-expiry:${lot.id}:${threshold}`,
        );
      }
    }
  } catch {
    // Reminder generation is best-effort and never blocks the notification feed.
  }
}

export async function applyIconicRewardReferralCode(
  userId: number,
  rawCode: string,
): Promise<void> {
  const code = rawCode.trim().toUpperCase();
  const [member] = await db
    .select({
      id: usersTable.id,
      mobile: usersTable.mobile,
      hasMembership: usersTable.hasMembership,
    })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!member) throw new IconicRewardsError("Account not found", 404);
  const mobile = normalizeMobile(member.mobile);
  if (!/^\d{10}$/.test(mobile)) {
    throw new IconicRewardsError("Add a valid mobile number before using a referral code");
  }
  if (member.hasMembership === true) {
    throw new IconicRewardsError("Existing members cannot apply a new-customer referral");
  }
  const duplicateAccounts = await db
    .select({ id: usersTable.id, mobile: usersTable.mobile })
    .from(usersTable)
    .where(
      and(
        sql`right(regexp_replace(${usersTable.mobile}, '[^0-9]', '', 'g'), 10) = ${mobile}`,
        sql`${usersTable.id} <> ${userId}`,
      ),
    )
    .limit(1);
  if (duplicateAccounts.length > 0) {
    throw new IconicRewardsError("This mobile number is already linked to another account");
  }

  const [priorPurchase] = await db
    .select({ id: packageBookingsTable.id })
    .from(packageBookingsTable)
    .where(
      and(
        or(
          eq(packageBookingsTable.userId, userId),
          sql`right(regexp_replace(${packageBookingsTable.mobile}, '[^0-9]', '', 'g'), 10) = ${mobile}`,
        ),
        inArray(packageBookingsTable.status, ["paid", "refunded"]),
      ),
    )
    .limit(1);
  const [priorMembership] = await db
    .select({ id: userMembershipsTable.id })
    .from(userMembershipsTable)
    .where(eq(userMembershipsTable.userId, userId))
    .limit(1);
  if (priorPurchase || priorMembership) {
    throw new IconicRewardsError("Referral codes must be applied before a membership purchase");
  }

  const [referrer] = await db
    .select({
      userId: iconicRewardsAccountsTable.userId,
      referralCode: iconicRewardsAccountsTable.referralCode,
    })
    .from(iconicRewardsAccountsTable)
    .where(eq(iconicRewardsAccountsTable.referralCode, code))
    .limit(1);
  if (!referrer) throw new IconicRewardsError("That Iconic Rewards code was not found", 404);
  if (referrer.userId === userId) {
    throw new IconicRewardsError("You can't use your own referral code");
  }
  const [referrerUser] = await db
    .select({ mobile: usersTable.mobile })
    .from(usersTable)
    .where(eq(usersTable.id, referrer.userId))
    .limit(1);
  if (referrerUser && normalizeMobile(referrerUser.mobile) === mobile) {
    throw new IconicRewardsError("You can't use a referral code from your own mobile number");
  }
  const [alreadyReferred] = await db
    .select({ id: iconicRewardsReferralsTable.id })
    .from(iconicRewardsReferralsTable)
    .where(eq(iconicRewardsReferralsTable.referredUserId, userId))
    .limit(1);
  if (alreadyReferred) {
    throw new IconicRewardsError("You have already used an Iconic Rewards referral code", 409);
  }

  try {
    await db.insert(iconicRewardsReferralsTable).values({
      referrerUserId: referrer.userId,
      referredUserId: userId,
      referralCode: code,
      status: "registered",
      reviewStatus: "pending",
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new IconicRewardsError("You have already used an Iconic Rewards referral code", 409);
    }
    throw error;
  }
  const [memberName] = await db
    .select({ name: usersTable.name })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  await safeNotify(
    referrer.userId,
    "A friend used your Iconic Rewards code",
    `${memberName?.name?.trim().split(/\s+/)[0] || "A friend"} registered with your code. Their membership payment will be validated before points are awarded.`,
    `iconic-reward-referral-registered:${userId}`,
  );
}

export async function recordIconicRewardsMembershipPayment(input: {
  userId: number | null;
  bookingId: number;
  gymId: number;
  amountInr: number;
  paidAt?: Date;
  paymentVerified: boolean;
}): Promise<void> {
  if (!input.userId) return;
  const paidAt = input.paidAt ?? new Date();
  const [referral] = await db
    .select()
    .from(iconicRewardsReferralsTable)
    .where(
      and(
        eq(iconicRewardsReferralsTable.referredUserId, input.userId),
        eq(iconicRewardsReferralsTable.status, "registered"),
      ),
    )
    .limit(1);
  if (!referral) return;
  const [updated] = await db
    .update(iconicRewardsReferralsTable)
    .set({
      status: "pending_validation",
      reviewStatus: input.paymentVerified ? "verified" : "pending",
      sourceType: "package_booking",
      purchaseId: input.bookingId,
      gymId: input.gymId,
      amountInr: Math.max(0, Math.round(input.amountInr)),
      paidAt,
      eligibleAt: new Date(paidAt.getTime() + 7 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(iconicRewardsReferralsTable.id, referral.id),
        eq(iconicRewardsReferralsTable.status, "registered"),
      ),
    )
    .returning();
  if (!updated) return;
  await safeNotify(
    updated.referrerUserId,
    "Your referral made a membership payment",
    input.paymentVerified
      ? "Payment received. The seven-day validation period has started."
      : "Payment received. The CRM team will verify this payment before the seven-day validation period can finish.",
    `iconic-reward-payment:${updated.id}`,
  );
}

export async function processDueIconicRewardReferrals(
  onlyReferrerUserId?: number,
): Promise<void> {
  const now = new Date();
  const filters = [
    eq(iconicRewardsReferralsTable.status, "pending_validation"),
    inArray(iconicRewardsReferralsTable.reviewStatus, ["verified", "cleared"]),
    lte(iconicRewardsReferralsTable.eligibleAt, now),
  ];
  const due = await db
    .select()
    .from(iconicRewardsReferralsTable)
    .where(
      and(
        ...filters,
        ...(onlyReferrerUserId
          ? [eq(iconicRewardsReferralsTable.referrerUserId, onlyReferrerUserId)]
          : []),
      ),
    )
    .orderBy(iconicRewardsReferralsTable.eligibleAt)
    .limit(500);

  for (const referral of due) {
    const [booking] = await db
      .select({
        status: packageBookingsTable.status,
        amountInr: packageBookingsTable.amountInr,
        gymId: packageBookingsTable.gymId,
      })
      .from(packageBookingsTable)
      .where(eq(packageBookingsTable.id, referral.purchaseId))
      .limit(1);
    if (!booking || booking.status !== "paid") {
      await db
        .update(iconicRewardsReferralsTable)
        .set({
          status: "reversed",
          reversalReason: "Membership payment did not remain paid through validation",
          updatedAt: now,
        })
        .where(
          and(
            eq(iconicRewardsReferralsTable.id, referral.id),
            eq(iconicRewardsReferralsTable.status, "pending_validation"),
          ),
        );
      continue;
    }
    await ensureIconicRewardsAccount(referral.referrerUserId);
    let qualifiedCount = 0;
    let qualified = false;
    await db.transaction(async (tx) => {
      await lockAccount(tx, referral.referrerUserId);
      const [locked] = await tx
        .select()
        .from(iconicRewardsReferralsTable)
        .where(eq(iconicRewardsReferralsTable.id, referral.id))
        .for("update");
      if (
        !locked ||
        locked.status !== "pending_validation" ||
        !["verified", "cleared"].includes(locked.reviewStatus) ||
        !locked.eligibleAt ||
        locked.eligibleAt > now
      ) {
        return;
      }
      const [updated] = await tx
        .update(iconicRewardsReferralsTable)
        .set({
          status: "qualified",
          amountInr: Math.max(0, Math.round(booking.amountInr)),
          gymId: booking.gymId,
          updatedAt: now,
        })
        .where(eq(iconicRewardsReferralsTable.id, referral.id))
        .returning({ id: iconicRewardsReferralsTable.id });
      if (!updated) return;
      qualified = true;
      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(iconicRewardsReferralsTable)
        .where(
          and(
            eq(iconicRewardsReferralsTable.referrerUserId, referral.referrerUserId),
            eq(iconicRewardsReferralsTable.status, "qualified"),
          ),
        );
      qualifiedCount = Number(countRow?.count ?? 0);
      const [referredUser] = await tx
        .select({ name: usersTable.name })
        .from(usersTable)
        .where(eq(usersTable.id, referral.referredUserId))
        .limit(1);
      const firstName = referredUser?.name.trim().split(/\s+/)[0] || "a friend";
      await grantCredit(tx, {
        userId: referral.referrerUserId,
        sourceType: "referral_base",
        sourceId: String(referral.id),
        referralId: referral.id,
        points: ICONIC_REWARDS_PER_REFERRAL,
        note: `${ICONIC_REWARDS_PER_REFERRAL} points — ${firstName} completed a qualifying membership`,
        now,
      });

      if (ICONIC_REWARD_MILESTONES.includes(qualifiedCount)) {
        const bonus = milestoneBonusPoints(qualifiedCount);
        if (bonus > 0) {
          await grantCredit(tx, {
            userId: referral.referrerUserId,
            sourceType: "milestone_bonus",
            sourceId: String(qualifiedCount),
            referralId: referral.id,
            milestoneCount: qualifiedCount,
            points: bonus,
            note: `${qualifiedCount}-referral milestone bonus`,
            now,
          });
        }
      }
      for (const gift of DEFAULT_GIFTS) {
        if (gift.milestoneCount > qualifiedCount) continue;
        const [giftRow] = await tx
          .select({ id: iconicRewardsGiftsTable.id, costInr: iconicRewardsGiftsTable.costInr })
          .from(iconicRewardsGiftsTable)
          .where(eq(iconicRewardsGiftsTable.milestoneCount, gift.milestoneCount))
          .limit(1);
        if (!giftRow) continue;
        await tx
          .insert(iconicRewardsGiftClaimsTable)
          .values({
            userId: referral.referrerUserId,
            giftId: giftRow.id,
            milestoneCount: gift.milestoneCount,
            status: "unlocked",
            costInr: giftRow.costInr,
          })
          .onConflictDoNothing({
            target: [
              iconicRewardsGiftClaimsTable.userId,
              iconicRewardsGiftClaimsTable.milestoneCount,
            ],
          });
      }
    });
    if (!qualified) continue;
    await safeNotify(
      referral.referrerUserId,
      "Referral reward credited",
      `You earned ${ICONIC_REWARDS_PER_REFERRAL.toLocaleString("en-IN")} Iconic Rewards points.`,
      `iconic-reward-credit:${referral.id}`,
    );
    if (ICONIC_REWARD_MILESTONES.includes(qualifiedCount)) {
      await safeNotify(
        referral.referrerUserId,
        `${qualifiedCount}-referral milestone reached`,
        `Your milestone bonus has been added to Iconic Rewards.`,
        `iconic-reward-milestone:${qualifiedCount}:${referral.referrerUserId}`,
      );
    }
    const beforeTier = tierForReferralCount(qualifiedCount - 1);
    const afterTier = tierForReferralCount(qualifiedCount);
    if (beforeTier.key !== afterTier.key) {
      await safeNotify(
        referral.referrerUserId,
        `You reached ${afterTier.label}`,
        `Your Iconic Rewards digital tier card is now ${afterTier.label}.`,
        `iconic-reward-tier:${afterTier.key}:${referral.referrerUserId}`,
      );
    }
    for (const gift of DEFAULT_GIFTS) {
      if (gift.milestoneCount !== qualifiedCount) continue;
      await safeNotify(
        referral.referrerUserId,
        "Iconic Rewards gift unlocked",
        `You unlocked ${gift.name}. Open Iconic Rewards to request it from a branch.`,
        `iconic-reward-gift:${gift.milestoneCount}:${referral.referrerUserId}`,
      );
    }
  }
}

export async function reserveIconicRewardsRedemption(input: {
  userId: number;
  purchaseType: string;
  purchaseId: number;
  invoiceAfterDiscountsInr: number;
  requestedPoints: number;
}) {
  await ensureIconicRewardsAccount(input.userId);
  return db.transaction(async (tx) => {
    await lockAccount(tx, input.userId);
    await expireDueLotsInTransaction(tx, input.userId, new Date());
    const [existing] = await tx
      .select()
      .from(iconicRewardsRedemptionsTable)
      .where(
        and(
          eq(iconicRewardsRedemptionsTable.purchaseType, input.purchaseType),
          eq(iconicRewardsRedemptionsTable.purchaseId, input.purchaseId),
        ),
      )
      .limit(1);
    if (existing) {
      return {
        points: existing.status === "reserved" ? existing.points : 0,
        amountInr: existing.status === "reserved" ? existing.amountInr : 0,
        redemptionId: existing.id,
      };
    }
    const lots = await tx
      .select()
      .from(iconicRewardsCreditLotsTable)
      .where(
        and(
          eq(iconicRewardsCreditLotsTable.userId, input.userId),
          eq(iconicRewardsCreditLotsTable.status, "active"),
          sql`${iconicRewardsCreditLotsTable.remainingPoints} > 0`,
          sql`${iconicRewardsCreditLotsTable.expiresAt} > now()`,
        ),
      )
      .orderBy(iconicRewardsCreditLotsTable.expiresAt, iconicRewardsCreditLotsTable.id)
      .for("update");
    const availablePoints = lots.reduce((sum, lot) => sum + lot.remainingPoints, 0);
    const quote = quoteIconicRewardsRedemption({
      invoiceAfterDiscountsInr: input.invoiceAfterDiscountsInr,
      requestedPoints: input.requestedPoints,
      availablePoints,
    });
    if (quote.points <= 0) {
      return { points: 0, amountInr: 0, redemptionId: null };
    }
    const [redemption] = await tx
      .insert(iconicRewardsRedemptionsTable)
      .values({
        userId: input.userId,
        purchaseType: input.purchaseType,
        purchaseId: input.purchaseId,
        points: quote.points,
        amountInr: quote.amountInr,
        status: "reserved",
      })
      .returning();
    if (!redemption) throw new Error("Could not reserve Iconic Rewards points");
    let remainingToAllocate = quote.points;
    for (const lot of lots) {
      if (remainingToAllocate <= 0) break;
      const amount = Math.min(lot.remainingPoints, remainingToAllocate);
      if (amount <= 0) continue;
      await tx
        .update(iconicRewardsCreditLotsTable)
        .set({ remainingPoints: lot.remainingPoints - amount })
        .where(eq(iconicRewardsCreditLotsTable.id, lot.id));
      await tx.insert(iconicRewardsRedemptionAllocationsTable).values({
        redemptionId: redemption.id,
        creditLotId: lot.id,
        points: amount,
      });
      remainingToAllocate -= amount;
    }
    if (remainingToAllocate !== 0) {
      throw new Error("Iconic Rewards reservation allocation did not balance");
    }
    await tx.insert(iconicRewardsLedgerTable).values({
      userId: input.userId,
      kind: "redemption_reserved",
      pointsDelta: 0,
      referenceType: "redemption_reserved",
      referenceId: String(redemption.id),
      note: `${quote.points} points reserved for membership purchase #${input.purchaseId}`,
    });
    return {
      points: quote.points,
      amountInr: quote.amountInr,
      redemptionId: redemption.id,
    };
  });
}

export async function settleIconicRewardsRedemption(
  userId: number,
  purchaseType: string,
  purchaseId: number,
): Promise<number> {
  await ensureIconicRewardsAccount(userId);
  return db.transaction(async (tx) => {
    await lockAccount(tx, userId);
    const [redemption] = await tx
      .select()
      .from(iconicRewardsRedemptionsTable)
      .where(
        and(
          eq(iconicRewardsRedemptionsTable.userId, userId),
          eq(iconicRewardsRedemptionsTable.purchaseType, purchaseType),
          eq(iconicRewardsRedemptionsTable.purchaseId, purchaseId),
        ),
      )
      .for("update");
    if (!redemption || redemption.status !== "reserved") return 0;
    await tx
      .update(iconicRewardsRedemptionsTable)
      .set({ status: "settled", settledAt: new Date() })
      .where(eq(iconicRewardsRedemptionsTable.id, redemption.id));
    await tx.insert(iconicRewardsLedgerTable).values({
      userId,
      kind: "redemption",
      pointsDelta: -redemption.points,
      referenceType: "redemption",
      referenceId: String(redemption.id),
      note: `${redemption.points} points redeemed on membership purchase #${purchaseId}`,
    }).onConflictDoNothing();
    return redemption.points;
  });
}

export async function releaseIconicRewardsRedemption(
  userId: number,
  purchaseType: string,
  purchaseId: number,
): Promise<void> {
  await ensureIconicRewardsAccount(userId);
  await db.transaction(async (tx) => {
    await lockAccount(tx, userId);
    const [redemption] = await tx
      .select()
      .from(iconicRewardsRedemptionsTable)
      .where(
        and(
          eq(iconicRewardsRedemptionsTable.userId, userId),
          eq(iconicRewardsRedemptionsTable.purchaseType, purchaseType),
          eq(iconicRewardsRedemptionsTable.purchaseId, purchaseId),
        ),
      )
      .for("update");
    if (!redemption || redemption.status !== "reserved") return;
    const allocations = await tx
      .select()
      .from(iconicRewardsRedemptionAllocationsTable)
      .where(eq(iconicRewardsRedemptionAllocationsTable.redemptionId, redemption.id));
    const now = new Date();
    for (const allocation of allocations) {
      const [lot] = await tx
        .select()
        .from(iconicRewardsCreditLotsTable)
        .where(eq(iconicRewardsCreditLotsTable.id, allocation.creditLotId))
        .for("update");
      if (!lot || lot.status !== "active" || lot.expiresAt <= now) continue;
      await tx
        .update(iconicRewardsCreditLotsTable)
        .set({ remainingPoints: lot.remainingPoints + allocation.points })
        .where(eq(iconicRewardsCreditLotsTable.id, lot.id));
    }
    await tx
      .update(iconicRewardsRedemptionsTable)
      .set({ status: "released" })
      .where(eq(iconicRewardsRedemptionsTable.id, redemption.id));
    await tx.insert(iconicRewardsLedgerTable).values({
      userId,
      kind: "redemption_released",
      pointsDelta: 0,
      referenceType: "redemption_released",
      referenceId: String(redemption.id),
      note: `${redemption.points} reserved points released after an incomplete purchase`,
    }).onConflictDoNothing();
  });
}

export async function refundIconicRewardsRedemption(
  userId: number,
  purchaseType: string,
  purchaseId: number,
): Promise<number> {
  await ensureIconicRewardsAccount(userId);
  return db.transaction(async (tx) => {
    await lockAccount(tx, userId);
    const [redemption] = await tx
      .select()
      .from(iconicRewardsRedemptionsTable)
      .where(
        and(
          eq(iconicRewardsRedemptionsTable.userId, userId),
          eq(iconicRewardsRedemptionsTable.purchaseType, purchaseType),
          eq(iconicRewardsRedemptionsTable.purchaseId, purchaseId),
        ),
      )
      .for("update");
    if (!redemption || redemption.status !== "settled") return 0;
    const allocations = await tx
      .select()
      .from(iconicRewardsRedemptionAllocationsTable)
      .where(eq(iconicRewardsRedemptionAllocationsTable.redemptionId, redemption.id));
    const now = new Date();
    let restored = 0;
    for (const allocation of allocations) {
      const [lot] = await tx
        .select()
        .from(iconicRewardsCreditLotsTable)
        .where(eq(iconicRewardsCreditLotsTable.id, allocation.creditLotId))
        .for("update");
      if (!lot || lot.status !== "active" || lot.expiresAt <= now) continue;
      await tx
        .update(iconicRewardsCreditLotsTable)
        .set({ remainingPoints: lot.remainingPoints + allocation.points })
        .where(eq(iconicRewardsCreditLotsTable.id, lot.id));
      restored += allocation.points;
    }
    await tx
      .update(iconicRewardsRedemptionsTable)
      .set({ status: "refunded" })
      .where(eq(iconicRewardsRedemptionsTable.id, redemption.id));
    if (restored > 0) {
      await tx.insert(iconicRewardsLedgerTable).values({
        userId,
        kind: "redemption_refund",
        pointsDelta: restored,
        referenceType: "redemption_refund",
        referenceId: String(redemption.id),
        note: `Restored ${restored} unexpired points after membership refund`,
      }).onConflictDoNothing();
    }
    return restored;
  });
}

async function reverseCreditLot(
  tx: Tx,
  input: {
    lot: typeof iconicRewardsCreditLotsTable.$inferSelect;
    userId: number;
    referralId: number;
    actorAdminId: number;
    reason: string;
    referenceType: string;
  },
): Promise<void> {
  const [expiry] = await tx
    .select({ pointsDelta: iconicRewardsLedgerTable.pointsDelta })
    .from(iconicRewardsLedgerTable)
    .where(
      and(
        eq(iconicRewardsLedgerTable.referenceType, "expiry"),
        eq(iconicRewardsLedgerTable.referenceId, String(input.lot.id)),
      ),
    )
    .limit(1);
  const expiredPoints = Math.abs(Math.min(0, expiry?.pointsDelta ?? 0));
  const reversedPoints = Math.max(0, input.lot.points - expiredPoints);
  const debtIncrease = Math.max(
    0,
    input.lot.points - expiredPoints - input.lot.remainingPoints,
  );
  await tx
    .update(iconicRewardsCreditLotsTable)
    .set({ remainingPoints: 0, status: "reversed" })
    .where(eq(iconicRewardsCreditLotsTable.id, input.lot.id));
  if (reversedPoints > 0) {
    await tx.insert(iconicRewardsLedgerTable).values({
      userId: input.userId,
      kind: "reversal",
      pointsDelta: -reversedPoints,
      referenceType: input.referenceType,
      referenceId: String(input.lot.id),
      referralId: input.referralId,
      actorAdminId: input.actorAdminId,
      note: input.reason,
    }).onConflictDoNothing();
  }
  if (debtIncrease > 0) {
    await tx
      .update(iconicRewardsAccountsTable)
      .set({
        pointsDebt: sql`${iconicRewardsAccountsTable.pointsDebt} + ${debtIncrease}`,
        updatedAt: new Date(),
      })
      .where(eq(iconicRewardsAccountsTable.userId, input.userId));
  }
}

export async function reverseIconicRewardsReferral(
  referralId: number,
  reason: string,
  actorAdminId: number,
): Promise<void> {
  const cleanReason = reason.trim();
  if (cleanReason.length < 8) {
    throw new IconicRewardsError("Enter a reason of at least 8 characters");
  }
  const [referral] = await db
    .select()
    .from(iconicRewardsReferralsTable)
    .where(eq(iconicRewardsReferralsTable.id, referralId))
    .limit(1);
  if (!referral) throw new IconicRewardsError("Referral not found", 404);
  if (referral.status === "reversed") return;
  await ensureIconicRewardsAccount(referral.referrerUserId);
  await db.transaction(async (tx) => {
    await lockAccount(tx, referral.referrerUserId);
    const [locked] = await tx
      .select()
      .from(iconicRewardsReferralsTable)
      .where(eq(iconicRewardsReferralsTable.id, referralId))
      .for("update");
    if (!locked || locked.status === "reversed") return;
    await tx
      .update(iconicRewardsReferralsTable)
      .set({
        status: "reversed",
        reversalReason: cleanReason,
        reviewedByAdminId: actorAdminId,
        reviewNote: cleanReason,
        updatedAt: new Date(),
      })
      .where(eq(iconicRewardsReferralsTable.id, referralId));
    const [countRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(iconicRewardsReferralsTable)
      .where(
        and(
          eq(iconicRewardsReferralsTable.referrerUserId, referral.referrerUserId),
          eq(iconicRewardsReferralsTable.status, "qualified"),
        ),
      );
    const qualifiedCount = Number(countRow?.count ?? 0);
    const lots = await tx
      .select()
      .from(iconicRewardsCreditLotsTable)
      .where(
        and(
          eq(iconicRewardsCreditLotsTable.userId, referral.referrerUserId),
          eq(iconicRewardsCreditLotsTable.referralId, referralId),
          inArray(iconicRewardsCreditLotsTable.status, ["active", "expired"]),
        ),
      )
      .for("update");
    for (const lot of lots) {
      await reverseCreditLot(tx, {
        lot,
        userId: referral.referrerUserId,
        referralId,
        actorAdminId,
        reason: cleanReason,
        referenceType: "reversal",
      });
    }
    const milestoneLots = await tx
      .select()
      .from(iconicRewardsCreditLotsTable)
      .where(
        and(
          eq(iconicRewardsCreditLotsTable.userId, referral.referrerUserId),
          eq(iconicRewardsCreditLotsTable.sourceType, "milestone_bonus"),
          sql`${iconicRewardsCreditLotsTable.milestoneCount} > ${qualifiedCount}`,
          inArray(iconicRewardsCreditLotsTable.status, ["active", "expired"]),
        ),
      )
      .for("update");
    for (const lot of milestoneLots) {
      await reverseCreditLot(tx, {
        lot,
        userId: referral.referrerUserId,
        referralId,
        actorAdminId,
        reason: `Milestone bonus reversed after referral reversal: ${cleanReason}`,
        referenceType: "milestone_reversal",
      });
    }
    const claims = await tx
      .select()
      .from(iconicRewardsGiftClaimsTable)
      .where(
        and(
          eq(iconicRewardsGiftClaimsTable.userId, referral.referrerUserId),
          sql`${iconicRewardsGiftClaimsTable.milestoneCount} > ${qualifiedCount}`,
          inArray(iconicRewardsGiftClaimsTable.status, ["unlocked", "requested", "ready"]),
        ),
      );
    for (const claim of claims) {
      await tx
        .update(iconicRewardsGiftClaimsTable)
        .set({
          status: claim.status === "unlocked" ? "cancelled" : "needs_review",
          note: "Eligibility changed after a referral payment reversal",
          updatedAt: new Date(),
        })
        .where(eq(iconicRewardsGiftClaimsTable.id, claim.id));
    }
  });
  await safeNotify(
    referral.referrerUserId,
    "Iconic Rewards referral reversed",
    "A membership payment was reversed and the related referral rewards were adjusted. Contact the branch if you have questions.",
    `iconic-reward-reversal:${referralId}`,
  );
}

export async function reviewIconicRewardReferral(input: {
  referralId: number;
  action: "verify" | "flag" | "clear";
  reason: string;
  adminId: number;
}) {
  const reason = input.reason.trim();
  if (reason.length < 8) {
    throw new IconicRewardsError("Enter a review note of at least 8 characters");
  }
  const [referral] = await db
    .select()
    .from(iconicRewardsReferralsTable)
    .where(eq(iconicRewardsReferralsTable.id, input.referralId))
    .limit(1);
  if (!referral) throw new IconicRewardsError("Referral not found", 404);
  if (input.action === "verify" || input.action === "clear") {
    if (referral.status !== "pending_validation") {
      throw new IconicRewardsError("Only a pending membership payment can be verified");
    }
    const [booking] = await db
      .select({ status: packageBookingsTable.status })
      .from(packageBookingsTable)
      .where(eq(packageBookingsTable.id, referral.purchaseId))
      .limit(1);
    if (booking?.status !== "paid") {
      throw new IconicRewardsError("The linked membership purchase is not currently paid");
    }
  }
  const reviewStatus =
    input.action === "flag"
      ? "flagged"
      : input.action === "clear"
        ? "cleared"
        : "verified";
  const [updated] = await db
    .update(iconicRewardsReferralsTable)
    .set({
      reviewStatus,
      suspiciousReason: input.action === "flag" ? reason : "",
      reviewedByAdminId: input.adminId,
      reviewNote: reason,
      updatedAt: new Date(),
    })
    .where(eq(iconicRewardsReferralsTable.id, input.referralId))
    .returning();
  return updated;
}

export async function requestIconicRewardsAdjustment(input: {
  userId: number;
  pointsDelta: number;
  reason: string;
  adminId: number;
}) {
  const pointsDelta = Math.trunc(input.pointsDelta);
  const reason = input.reason.trim();
  if (!Number.isInteger(pointsDelta) || pointsDelta === 0 || Math.abs(pointsDelta) > 100_000) {
    throw new IconicRewardsError("Enter an adjustment from 1 to 100,000 points");
  }
  if (reason.length < 8 || reason.length > 500) {
    throw new IconicRewardsError("Enter a reason between 8 and 500 characters");
  }
  const [user] = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.id, input.userId))
    .limit(1);
  if (!user) throw new IconicRewardsError("Member not found", 404);
  const [adjustment] = await db
    .insert(iconicRewardsAdjustmentsTable)
    .values({
      userId: input.userId,
      pointsDelta,
      reason,
      requestedByAdminId: input.adminId,
      status: "pending",
    })
    .returning();
  return adjustment;
}

export async function decideIconicRewardsAdjustment(input: {
  adjustmentId: number;
  approve: boolean;
  adminId: number;
}) {
  const [adjustment] = await db
    .select()
    .from(iconicRewardsAdjustmentsTable)
    .where(eq(iconicRewardsAdjustmentsTable.id, input.adjustmentId))
    .limit(1);
  if (!adjustment) throw new IconicRewardsError("Adjustment request not found", 404);
  if (adjustment.status !== "pending") {
    throw new IconicRewardsError("This adjustment request has already been reviewed", 409);
  }
  if (input.approve && adjustment.requestedByAdminId === input.adminId) {
    throw new IconicRewardsError("A different administrator must approve this adjustment", 403);
  }
  await ensureIconicRewardsAccount(adjustment.userId);
  await db.transaction(async (tx) => {
    await lockAccount(tx, adjustment.userId);
    const [locked] = await tx
      .select()
      .from(iconicRewardsAdjustmentsTable)
      .where(eq(iconicRewardsAdjustmentsTable.id, input.adjustmentId))
      .for("update");
    if (!locked || locked.status !== "pending") {
      throw new IconicRewardsError("This adjustment request has already been reviewed", 409);
    }
    if (!input.approve) {
      await tx
        .update(iconicRewardsAdjustmentsTable)
        .set({
          status: "rejected",
          approvedByAdminId: input.adminId,
          resolvedAt: new Date(),
        })
        .where(eq(iconicRewardsAdjustmentsTable.id, input.adjustmentId));
      return;
    }
    if (locked.pointsDelta > 0) {
      await grantCredit(tx, {
        userId: locked.userId,
        sourceType: "manual_adjustment",
        sourceId: String(locked.id),
        points: locked.pointsDelta,
        actorAdminId: input.adminId,
        note: locked.reason,
      });
    } else {
      const lots = await tx
        .select()
        .from(iconicRewardsCreditLotsTable)
        .where(
          and(
            eq(iconicRewardsCreditLotsTable.userId, locked.userId),
            eq(iconicRewardsCreditLotsTable.status, "active"),
            sql`${iconicRewardsCreditLotsTable.remainingPoints} > 0`,
            sql`${iconicRewardsCreditLotsTable.expiresAt} > now()`,
          ),
        )
        .orderBy(iconicRewardsCreditLotsTable.expiresAt, iconicRewardsCreditLotsTable.id)
        .for("update");
      const requested = Math.abs(locked.pointsDelta);
      const available = lots.reduce((sum, lot) => sum + lot.remainingPoints, 0);
      if (available < requested) {
        throw new IconicRewardsError("Member does not have enough available points", 409);
      }
      let remaining = requested;
      for (const lot of lots) {
        if (remaining <= 0) break;
        const take = Math.min(lot.remainingPoints, remaining);
        await tx
          .update(iconicRewardsCreditLotsTable)
          .set({ remainingPoints: lot.remainingPoints - take })
          .where(eq(iconicRewardsCreditLotsTable.id, lot.id));
        remaining -= take;
      }
      await tx.insert(iconicRewardsLedgerTable).values({
        userId: locked.userId,
        kind: "manual_adjustment",
        pointsDelta: -requested,
        referenceType: "manual_adjustment",
        referenceId: String(locked.id),
        actorAdminId: input.adminId,
        note: locked.reason,
      });
    }
    await tx
      .update(iconicRewardsAdjustmentsTable)
      .set({
        status: "approved",
        approvedByAdminId: input.adminId,
        resolvedAt: new Date(),
      })
      .where(eq(iconicRewardsAdjustmentsTable.id, input.adjustmentId));
  });
  return { ok: true };
}

export async function claimIconicRewardsGift(input: {
  userId: number;
  claimId: number;
  gymId: number;
}) {
  return db.transaction(async (tx) => {
    const [claim] = await tx
      .select()
      .from(iconicRewardsGiftClaimsTable)
      .where(
        and(
          eq(iconicRewardsGiftClaimsTable.id, input.claimId),
          eq(iconicRewardsGiftClaimsTable.userId, input.userId),
        ),
      )
      .for("update");
    if (!claim) throw new IconicRewardsError("Gift claim not found", 404);
    if (claim.status !== "unlocked") {
      throw new IconicRewardsError("This gift is not available to claim", 409);
    }
    const [qualifiedRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(iconicRewardsReferralsTable)
      .where(
        and(
          eq(iconicRewardsReferralsTable.referrerUserId, input.userId),
          eq(iconicRewardsReferralsTable.status, "qualified"),
        ),
      );
    if (Number(qualifiedRow?.count ?? 0) < claim.milestoneCount) {
      throw new IconicRewardsError("Gift eligibility changed; contact the branch", 409);
    }
    const [gift] = await tx
      .select()
      .from(iconicRewardsGiftsTable)
      .where(eq(iconicRewardsGiftsTable.id, claim.giftId))
      .for("update");
    if (!gift || !gift.isActive) {
      throw new IconicRewardsError("This gift is temporarily unavailable", 409);
    }
    if (gift.inventory < 1) {
      throw new IconicRewardsError("This gift is out of stock; please try again later", 409);
    }
    await tx
      .update(iconicRewardsGiftsTable)
      .set({ inventory: sql`${iconicRewardsGiftsTable.inventory} - 1`, updatedAt: new Date() })
      .where(
        and(
          eq(iconicRewardsGiftsTable.id, gift.id),
          sql`${iconicRewardsGiftsTable.inventory} > 0`,
        ),
      );
    const [updated] = await tx
      .update(iconicRewardsGiftClaimsTable)
      .set({
        status: "requested",
        gymId: input.gymId,
        costInr: gift.costInr,
        claimedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(iconicRewardsGiftClaimsTable.id, claim.id),
          eq(iconicRewardsGiftClaimsTable.status, "unlocked"),
        ),
      )
      .returning();
    const [inventory] = await tx
      .select({ inventory: iconicRewardsGiftsTable.inventory })
      .from(iconicRewardsGiftsTable)
      .where(eq(iconicRewardsGiftsTable.id, gift.id));
    return {
      ...updated,
      giftName: gift.name,
      giftDescription: gift.description,
      inventory: inventory?.inventory ?? 0,
    };
  });
}

export async function updateIconicRewardsGiftClaim(input: {
  claimId: number;
  action: "ready" | "collected" | "cancel";
  note: string;
  adminId: number;
}) {
  const transitions: Record<string, readonly string[]> = {
    ready: ["requested"],
    collected: ["ready"],
    cancel: ["requested", "ready"],
  };
  const status =
    input.action === "cancel"
      ? "cancelled"
      : input.action === "ready"
        ? "ready"
        : "collected";
  const [updated, userId] = await db.transaction(async (tx) => {
    const [claim] = await tx
      .select()
      .from(iconicRewardsGiftClaimsTable)
      .where(eq(iconicRewardsGiftClaimsTable.id, input.claimId))
      .for("update");
    if (!claim) throw new IconicRewardsError("Gift claim not found", 404);
    if (!transitions[input.action]?.includes(claim.status)) {
      throw new IconicRewardsError("This gift claim cannot be changed to that status", 409);
    }
    if (input.action === "cancel") {
      await tx
        .update(iconicRewardsGiftsTable)
        .set({ inventory: sql`${iconicRewardsGiftsTable.inventory} + 1`, updatedAt: new Date() })
        .where(eq(iconicRewardsGiftsTable.id, claim.giftId));
    }
    const [row] = await tx
      .update(iconicRewardsGiftClaimsTable)
      .set({
        status,
        note: input.note.trim(),
        ...(input.action === "ready" ? { readyAt: new Date() } : {}),
        ...(input.action === "collected"
          ? { collectedAt: new Date(), acknowledgedByAdminId: input.adminId }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(iconicRewardsGiftClaimsTable.id, claim.id))
      .returning();
    return [row, claim.userId] as const;
  });
  if (updated && userId) {
    await safeNotify(
      userId,
      input.action === "ready"
        ? "Your Iconic Rewards gift is ready"
        : input.action === "collected"
          ? "Your Iconic Rewards gift was collected"
          : "Your Iconic Rewards gift claim was cancelled",
      input.note.trim() || "Open Iconic Rewards for the latest gift status.",
      `iconic-reward-gift-claim:${input.claimId}:${status}`,
    );
  }
  return updated;
}

export async function getIconicRewardsMemberSummary(userId: number) {
  await ensureIconicRewardsAccount(userId);
  await processDueIconicRewardReferrals(userId);
  await expireDueIconicRewardLots(userId);
  const [account] = await db
    .select()
    .from(iconicRewardsAccountsTable)
    .where(eq(iconicRewardsAccountsTable.userId, userId))
    .limit(1);
  const referrals = await db
    .select({
      id: iconicRewardsReferralsTable.id,
      referralCode: iconicRewardsReferralsTable.referralCode,
      status: iconicRewardsReferralsTable.status,
      reviewStatus: iconicRewardsReferralsTable.reviewStatus,
      sourceType: iconicRewardsReferralsTable.sourceType,
      purchaseId: iconicRewardsReferralsTable.purchaseId,
      gymId: iconicRewardsReferralsTable.gymId,
      amountInr: iconicRewardsReferralsTable.amountInr,
      paidAt: iconicRewardsReferralsTable.paidAt,
      eligibleAt: iconicRewardsReferralsTable.eligibleAt,
      registeredAt: iconicRewardsReferralsTable.registeredAt,
      referredName: usersTable.name,
    })
    .from(iconicRewardsReferralsTable)
    .leftJoin(usersTable, eq(iconicRewardsReferralsTable.referredUserId, usersTable.id))
    .where(eq(iconicRewardsReferralsTable.referrerUserId, userId))
    .orderBy(desc(iconicRewardsReferralsTable.registeredAt))
    .limit(50);
  const referredBy = await db
    .select({ referralCode: iconicRewardsReferralsTable.referralCode })
    .from(iconicRewardsReferralsTable)
    .where(eq(iconicRewardsReferralsTable.referredUserId, userId))
    .limit(1);
  const purchaseIds = referrals
    .map((row) => row.purchaseId)
    .filter((id) => id > 0);
  const bookings = purchaseIds.length
    ? await db
        .select({
          id: packageBookingsTable.id,
          status: packageBookingsTable.status,
          gymName: packageBookingsTable.gymName,
          paidAt: packageBookingsTable.paidAt,
        })
        .from(packageBookingsTable)
        .where(inArray(packageBookingsTable.id, purchaseIds))
    : [];
  const bookingById = new Map(bookings.map((booking) => [booking.id, booking]));
  const lots = await db
    .select()
    .from(iconicRewardsCreditLotsTable)
    .where(
      and(
        eq(iconicRewardsCreditLotsTable.userId, userId),
        inArray(iconicRewardsCreditLotsTable.status, ["active", "expired", "reversed"]),
      ),
    )
    .orderBy(iconicRewardsCreditLotsTable.expiresAt);
  const ledger = await db
    .select()
    .from(iconicRewardsLedgerTable)
    .where(eq(iconicRewardsLedgerTable.userId, userId))
    .orderBy(desc(iconicRewardsLedgerTable.createdAt))
    .limit(100);
  const [referralCounts] = await db
    .select({
      total: sql<number>`count(*)::int`,
      qualified: sql<number>`count(*) filter (where ${iconicRewardsReferralsTable.status} = 'qualified')::int`,
      pending: sql<number>`count(*) filter (where ${iconicRewardsReferralsTable.status} = 'pending_validation')::int`,
    })
    .from(iconicRewardsReferralsTable)
    .where(eq(iconicRewardsReferralsTable.referrerUserId, userId));
  const qualifiedCount = Number(referralCounts?.qualified ?? 0);
  await ensureGiftClaims(userId, qualifiedCount);
  const gifts = await db
    .select({
      claimId: iconicRewardsGiftClaimsTable.id,
      milestoneCount: iconicRewardsGiftsTable.milestoneCount,
      name: iconicRewardsGiftsTable.name,
      description: iconicRewardsGiftsTable.description,
      inventory: iconicRewardsGiftsTable.inventory,
      costInr: iconicRewardsGiftClaimsTable.costInr,
      status: iconicRewardsGiftClaimsTable.status,
      gymId: iconicRewardsGiftClaimsTable.gymId,
      claimedAt: iconicRewardsGiftClaimsTable.claimedAt,
      readyAt: iconicRewardsGiftClaimsTable.readyAt,
      collectedAt: iconicRewardsGiftClaimsTable.collectedAt,
      note: iconicRewardsGiftClaimsTable.note,
    })
    .from(iconicRewardsGiftClaimsTable)
    .innerJoin(
      iconicRewardsGiftsTable,
      eq(iconicRewardsGiftClaimsTable.giftId, iconicRewardsGiftsTable.id),
    )
    .where(eq(iconicRewardsGiftClaimsTable.userId, userId))
    .orderBy(iconicRewardsGiftClaimsTable.milestoneCount);
  const claimByMilestone = new Map(gifts.map((gift) => [gift.milestoneCount, gift]));
  const giftRows = await db
    .select()
    .from(iconicRewardsGiftsTable)
    .orderBy(iconicRewardsGiftsTable.milestoneCount);
  const giftDetails = giftRows.map((gift) => {
    const claim = claimByMilestone.get(gift.milestoneCount);
    return {
      claimId: claim?.claimId ?? null,
      milestoneCount: gift.milestoneCount,
      name: gift.name,
      description: gift.description,
      inventory: gift.inventory,
      costInr: claim?.costInr ?? gift.costInr,
      status: claim?.status ?? "locked",
      gymId: claim?.gymId ?? 0,
      claimedAt: claim?.claimedAt?.toISOString() ?? null,
      readyAt: claim?.readyAt?.toISOString() ?? null,
      collectedAt: claim?.collectedAt?.toISOString() ?? null,
      note: claim?.note ?? "",
    };
  });
  const now = new Date();
  const availablePoints = lots
    .filter((lot) => lot.status === "active" && lot.expiresAt > now)
    .reduce((sum, lot) => sum + lot.remainingPoints, 0);
  const reservedRows = await db
    .select({ points: iconicRewardsRedemptionsTable.points })
    .from(iconicRewardsRedemptionsTable)
    .where(
      and(
        eq(iconicRewardsRedemptionsTable.userId, userId),
        eq(iconicRewardsRedemptionsTable.status, "reserved"),
      ),
    );
  const earnedPoints = ledger
    .filter((row) => row.kind === "credit")
    .reduce((sum, row) => sum + Math.max(0, row.pointsDelta), 0);
  const redeemedPoints = ledger
    .filter((row) => row.kind === "redemption")
    .reduce((sum, row) => sum + Math.abs(Math.min(0, row.pointsDelta)), 0);
  const expiredPoints = ledger
    .filter((row) => row.kind === "expiry")
    .reduce((sum, row) => sum + Math.abs(Math.min(0, row.pointsDelta)), 0);
  const tier = tierForReferralCount(qualifiedCount);
  const nextMilestone = nextReferralMilestone(qualifiedCount);
  const expiring = lots
    .filter(
      (lot) =>
        lot.status === "active" &&
        lot.remainingPoints > 0 &&
        lot.expiresAt > now &&
        lot.expiresAt.getTime() <= now.getTime() + 90 * 24 * 60 * 60 * 1000,
    )
    .slice(0, 20)
    .map((lot) => ({
      points: lot.remainingPoints,
      expiresAt: lot.expiresAt.toISOString(),
    }));

  return {
    referralCode: account!.referralCode,
    shareLink: `iconic-app://refer?code=${encodeURIComponent(account!.referralCode)}`,
    pointsAvailable: Math.max(0, availablePoints),
    pointsPending:
      Number(referralCounts?.pending ?? 0) * ICONIC_REWARDS_PER_REFERRAL,
    pointsEarned: earnedPoints,
    pointsRedeemed: redeemedPoints,
    pointsExpired: expiredPoints,
    pointsReserved: reservedRows.reduce((sum, row) => sum + row.points, 0),
    pointsDebt: account!.pointsDebt,
    qualifiedReferrals: qualifiedCount,
    totalReferrals: Number(referralCounts?.total ?? 0),
    tier: {
      key: tier.key,
      label: tier.label,
      color: tier.color,
      referralsRequired: tier.referrals,
    },
    nextMilestoneCount: nextMilestone,
    nextMilestoneTotalPoints: nextMilestone
      ? ICONIC_REWARD_MILESTONE_TOTALS[nextMilestone]!
      : null,
    appliedReferralCode: referredBy[0]?.referralCode ?? null,
    referrals: referrals.map((referral) => {
      const booking = bookingById.get(referral.purchaseId);
      return {
        id: referral.id,
        referralCode: referral.referralCode,
        referredName: referral.referredName?.trim() || "Iconic Fitness member",
        status: referral.status,
        reviewStatus: referral.reviewStatus,
        purchaseId: referral.purchaseId || null,
        paymentStatus: booking?.status ?? "not_started",
        branchName: booking?.gymName ?? "",
        amountInr: referral.amountInr,
        registeredAt: referral.registeredAt.toISOString(),
        paidAt: referral.paidAt?.toISOString() ?? null,
        eligibleAt: referral.eligibleAt?.toISOString() ?? null,
      };
    }),
    expiring,
    gifts: giftDetails,
    transactions: ledger
      .filter((row) => row.pointsDelta !== 0)
      .slice(0, 60)
      .map((row) => ({
        id: row.id,
        kind: row.kind,
        pointsDelta: row.pointsDelta,
        note: row.note,
        createdAt: row.createdAt.toISOString(),
      })),
  };
}

export async function listIconicRewardsAdminReferrals(input: {
  status?: string;
  reviewStatus?: string;
  branchId?: number;
  query?: string;
}) {
  const referrerUsers = alias(usersTable, "referrer_users");
  const referredUsers = alias(usersTable, "referred_users");
  const rows = await db
    .select({
      id: iconicRewardsReferralsTable.id,
      referrerUserId: iconicRewardsReferralsTable.referrerUserId,
      referredUserId: iconicRewardsReferralsTable.referredUserId,
      referralCode: iconicRewardsReferralsTable.referralCode,
      status: iconicRewardsReferralsTable.status,
      reviewStatus: iconicRewardsReferralsTable.reviewStatus,
      suspiciousReason: iconicRewardsReferralsTable.suspiciousReason,
      sourceType: iconicRewardsReferralsTable.sourceType,
      purchaseId: iconicRewardsReferralsTable.purchaseId,
      gymId: iconicRewardsReferralsTable.gymId,
      amountInr: iconicRewardsReferralsTable.amountInr,
      paidAt: iconicRewardsReferralsTable.paidAt,
      eligibleAt: iconicRewardsReferralsTable.eligibleAt,
      registeredAt: iconicRewardsReferralsTable.registeredAt,
      reviewNote: iconicRewardsReferralsTable.reviewNote,
      referrerName: referrerUsers.name,
      referredName: referredUsers.name,
      referrerMobile: referrerUsers.mobile,
      referrerEmail: referrerUsers.email,
      referredMobile: referredUsers.mobile,
      referredEmail: referredUsers.email,
      branchName: gymsTable.name,
      paymentStatus: packageBookingsTable.status,
    })
    .from(iconicRewardsReferralsTable)
    .leftJoin(referrerUsers, eq(iconicRewardsReferralsTable.referrerUserId, referrerUsers.id))
    .leftJoin(referredUsers, eq(iconicRewardsReferralsTable.referredUserId, referredUsers.id))
    .leftJoin(gymsTable, eq(iconicRewardsReferralsTable.gymId, gymsTable.id))
    .leftJoin(
      packageBookingsTable,
      eq(iconicRewardsReferralsTable.purchaseId, packageBookingsTable.id),
    )
    .orderBy(desc(iconicRewardsReferralsTable.registeredAt))
    .limit(1000);
  const query = input.query?.trim().toLowerCase();
  return rows
    .filter((row) => !input.status || input.status === "all" || row.status === input.status)
    .filter(
      (row) =>
        !input.reviewStatus ||
        input.reviewStatus === "all" ||
        row.reviewStatus === input.reviewStatus,
    )
    .filter((row) => !input.branchId || row.gymId === input.branchId)
    .filter(
      (row) =>
        !query ||
        [
          row.referralCode,
          row.referrerName,
          row.referredName,
          row.referrerMobile,
          row.referrerEmail,
          row.referredMobile,
          row.referredEmail,
          String(row.referrerUserId),
          String(row.referredUserId),
          String(row.purchaseId),
        ].some((value) => String(value ?? "").toLowerCase().includes(query)),
    )
    .map((row) => ({
      ...row,
      referrerName: row.referrerName ?? `Member #${row.referrerUserId}`,
      referredName: row.referredName ?? `Member #${row.referredUserId}`,
      branchName: row.branchName ?? "Unknown branch",
      paymentStatus: row.paymentStatus ?? "not_started",
      paidAt: row.paidAt?.toISOString() ?? null,
      eligibleAt: row.eligibleAt?.toISOString() ?? null,
      registeredAt: row.registeredAt.toISOString(),
    }));
}

export async function getIconicRewardsAdminOverview() {
  await processDueIconicRewardReferrals();
  const referrals = await db
    .select()
    .from(iconicRewardsReferralsTable);
  const qualifiedByMember = new Map<number, number>();
  for (const row of referrals) {
    if (row.status === "qualified") {
      qualifiedByMember.set(
        row.referrerUserId,
        (qualifiedByMember.get(row.referrerUserId) ?? 0) + 1,
      );
    }
  }
  const users = await db
    .select({ id: usersTable.id, name: usersTable.name })
    .from(usersTable)
    .where(inArray(usersTable.id, [...qualifiedByMember.keys()].length ? [...qualifiedByMember.keys()] : [0]));
  const userById = new Map(users.map((user) => [user.id, user]));
  const gyms = await db.select({ id: gymsTable.id, name: gymsTable.name }).from(gymsTable);
  const gymById = new Map(gyms.map((gym) => [gym.id, gym.name]));
  const lots = await db.select().from(iconicRewardsCreditLotsTable);
  const redemptions = await db.select().from(iconicRewardsRedemptionsTable);
  const ledger = await db.select().from(iconicRewardsLedgerTable);
  const claims = await db
    .select()
    .from(iconicRewardsGiftClaimsTable)
    .where(eq(iconicRewardsGiftClaimsTable.status, "collected"));
  const referralsTotal = referrals.length;
  const successful = referrals.filter((row) => row.status === "qualified").length;
  const collectionsInr = referrals
    .filter((row) => row.status === "qualified")
    .reduce((sum, row) => sum + row.amountInr, 0);
  const pointsIssued = ledger
    .filter((row) => row.kind === "credit")
    .reduce((sum, row) => sum + Math.max(0, row.pointsDelta), 0);
  const pointsRedeemed = ledger
    .filter((row) => row.kind === "redemption")
    .reduce((sum, row) => sum + Math.abs(Math.min(0, row.pointsDelta)), 0);
  const pointsExpired = ledger
    .filter((row) => row.kind === "expiry")
    .reduce((sum, row) => sum + Math.abs(Math.min(0, row.pointsDelta)), 0);
  const pointsOutstanding =
    lots
      .filter((lot) => lot.status === "active" && lot.expiresAt > new Date())
      .reduce((sum, lot) => sum + lot.remainingPoints, 0) +
    redemptions
      .filter((redemption) => redemption.status === "reserved")
      .reduce((sum, redemption) => sum + redemption.points, 0);
  const giftCostsInr = claims.reduce((sum, claim) => sum + claim.costInr, 0);
  const rewardsCostInr = Math.floor(pointsRedeemed / 10);
  const netAcquisitionCostInr = rewardsCostInr + giftCostsInr;
  const tiers = { silver: 0, gold: 0, platinum: 0, iconic: 0 };
  for (const count of qualifiedByMember.values()) {
    const tier = tierForReferralCount(count);
    if (tier.key in tiers) {
      tiers[tier.key as keyof typeof tiers] += 1;
    }
  }
  const branchStats = new Map<number, { referrals: number; successful: number; collectionsInr: number }>();
  for (const row of referrals) {
    const stats = branchStats.get(row.gymId) ?? {
      referrals: 0,
      successful: 0,
      collectionsInr: 0,
    };
    stats.referrals += 1;
    if (row.status === "qualified") {
      stats.successful += 1;
      stats.collectionsInr += row.amountInr;
    }
    branchStats.set(row.gymId, stats);
  }
  const leaderboard = [...qualifiedByMember.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([userId, qualifiedCount]) => ({
      userId,
      name: userById.get(userId)?.name ?? `Member #${userId}`,
      qualifiedReferrals: qualifiedCount,
      tier: tierForReferralCount(qualifiedCount).label,
    }));
  return {
    totals: {
      totalReferrals: referralsTotal,
      successfulReferrals: successful,
      conversionRate: referralsTotal ? Math.round((successful / referralsTotal) * 1000) / 10 : 0,
      collectionsInr,
      pointsIssued,
      pointsOutstanding,
      pointsRedeemed,
      pointsExpired,
      giftCostsInr,
      netAcquisitionCostInr,
      acquisitionCostPerReferralInr: successful
        ? Math.round((netAcquisitionCostInr / successful) * 100) / 100
        : 0,
    },
    tiers,
    branches: [...branchStats.entries()].map(([gymId, stats]) => ({
      gymId,
      branchName: gymById.get(gymId) ?? (gymId === 0 ? "Unmapped" : `Branch #${gymId}`),
      ...stats,
      conversionRate: stats.referrals
        ? Math.round((stats.successful / stats.referrals) * 1000) / 10
        : 0,
    })).sort((a, b) => a.branchName.localeCompare(b.branchName)),
    leaderboard,
  };
}

export async function listIconicRewardsAdminGifts() {
  await ensureDefaultGiftCatalog();
  return db
    .select()
    .from(iconicRewardsGiftsTable)
    .orderBy(iconicRewardsGiftsTable.milestoneCount);
}

export async function updateIconicRewardsGift(input: {
  giftId: number;
  name: string;
  description: string;
  inventory: number;
  costInr: number;
  isActive: boolean;
  adminId: number;
}) {
  if (!input.name.trim() || input.name.trim().length > 120) {
    throw new IconicRewardsError("Gift name is required and must be 120 characters or less");
  }
  if (
    !Number.isInteger(input.inventory) ||
    input.inventory < 0 ||
    !Number.isInteger(input.costInr) ||
    input.costInr < 0
  ) {
    throw new IconicRewardsError("Inventory and cost must be non-negative whole numbers");
  }
  const [gift] = await db
    .update(iconicRewardsGiftsTable)
    .set({
      name: input.name.trim(),
      description: input.description.trim(),
      inventory: input.inventory,
      costInr: input.costInr,
      isActive: input.isActive,
      updatedByAdminId: input.adminId,
      updatedAt: new Date(),
    })
    .where(eq(iconicRewardsGiftsTable.id, input.giftId))
    .returning();
  if (!gift) throw new IconicRewardsError("Gift not found", 404);
  return gift;
}

export async function listIconicRewardsGiftClaims() {
  await ensureDefaultGiftCatalog();
  const rows = await db
    .select({
      id: iconicRewardsGiftClaimsTable.id,
      userId: iconicRewardsGiftClaimsTable.userId,
      memberName: usersTable.name,
      giftId: iconicRewardsGiftClaimsTable.giftId,
      giftName: iconicRewardsGiftsTable.name,
      milestoneCount: iconicRewardsGiftClaimsTable.milestoneCount,
      gymId: iconicRewardsGiftClaimsTable.gymId,
      branchName: gymsTable.name,
      status: iconicRewardsGiftClaimsTable.status,
      costInr: iconicRewardsGiftClaimsTable.costInr,
      claimedAt: iconicRewardsGiftClaimsTable.claimedAt,
      readyAt: iconicRewardsGiftClaimsTable.readyAt,
      collectedAt: iconicRewardsGiftClaimsTable.collectedAt,
      note: iconicRewardsGiftClaimsTable.note,
    })
    .from(iconicRewardsGiftClaimsTable)
    .innerJoin(usersTable, eq(iconicRewardsGiftClaimsTable.userId, usersTable.id))
    .innerJoin(iconicRewardsGiftsTable, eq(iconicRewardsGiftClaimsTable.giftId, iconicRewardsGiftsTable.id))
    .leftJoin(gymsTable, eq(iconicRewardsGiftClaimsTable.gymId, gymsTable.id))
    .orderBy(desc(iconicRewardsGiftClaimsTable.createdAt))
    .limit(500);
  return rows.map((row) => ({
    ...row,
    branchName: row.branchName ?? "",
    claimedAt: row.claimedAt?.toISOString() ?? null,
    readyAt: row.readyAt?.toISOString() ?? null,
    collectedAt: row.collectedAt?.toISOString() ?? null,
  }));
}

export async function listIconicRewardsAdjustments() {
  return db
    .select({
      id: iconicRewardsAdjustmentsTable.id,
      userId: iconicRewardsAdjustmentsTable.userId,
      memberName: usersTable.name,
      pointsDelta: iconicRewardsAdjustmentsTable.pointsDelta,
      reason: iconicRewardsAdjustmentsTable.reason,
      status: iconicRewardsAdjustmentsTable.status,
      requestedByAdminId: iconicRewardsAdjustmentsTable.requestedByAdminId,
      approvedByAdminId: iconicRewardsAdjustmentsTable.approvedByAdminId,
      createdAt: iconicRewardsAdjustmentsTable.createdAt,
      resolvedAt: iconicRewardsAdjustmentsTable.resolvedAt,
    })
    .from(iconicRewardsAdjustmentsTable)
    .innerJoin(usersTable, eq(iconicRewardsAdjustmentsTable.userId, usersTable.id))
    .orderBy(desc(iconicRewardsAdjustmentsTable.createdAt))
    .limit(500);
}

export async function updateIconicRewardsPurchaseRefund(input: {
  referralId: number;
  reason: string;
  adminId: number;
}) {
  const [referral] = await db
    .select()
    .from(iconicRewardsReferralsTable)
    .where(eq(iconicRewardsReferralsTable.id, input.referralId))
    .limit(1);
  if (!referral) throw new IconicRewardsError("Referral not found", 404);
  if (!referral.purchaseId || referral.sourceType !== "package_booking") {
    throw new IconicRewardsError("This referral has no recorded membership purchase", 409);
  }
  const [purchase] = await db
    .select({
      userId: packageBookingsTable.userId,
      status: packageBookingsTable.status,
    })
    .from(packageBookingsTable)
    .where(eq(packageBookingsTable.id, referral.purchaseId))
    .limit(1);
  if (!purchase) throw new IconicRewardsError("Membership purchase not found", 404);
  if (purchase.status !== "paid" && purchase.status !== "refunded") {
    throw new IconicRewardsError("Only a paid membership purchase can be marked refunded", 409);
  }
  if (purchase.status === "paid") {
    const [booking] = await db
      .update(packageBookingsTable)
      .set({ status: "refunded" })
      .where(
        and(
          eq(packageBookingsTable.id, referral.purchaseId),
          eq(packageBookingsTable.status, "paid"),
        ),
      )
      .returning({ id: packageBookingsTable.id });
    if (!booking) {
      throw new IconicRewardsError("Membership payment status changed; refresh and review again", 409);
    }
  }
  if (purchase.userId) {
    await refundIconicRewardsRedemption(
      purchase.userId,
      "package_booking",
      referral.purchaseId,
    );
  }
  await reverseIconicRewardsReferral(input.referralId, input.reason, input.adminId);
}

export async function exportIconicRewardsReport(branchId?: number) {
  const referrals = await listIconicRewardsAdminReferrals({ branchId });
  const escape = (value: unknown) =>
    `"${String(value ?? "").replaceAll('"', '""')}"`;
  const lines = [
    [
      "Referral ID",
      "Referrer ID",
      "Referrer",
      "Referred Member ID",
      "Referred Member",
      "Branch",
      "Status",
      "Payment Review",
      "Payment Status",
      "Membership Purchase ID",
      "Collections INR",
      "Registered At",
      "Paid At",
      "Eligible At",
      "Review Note",
    ].map(escape).join(","),
    ...referrals.map((row) =>
      [
        row.id,
        row.referrerUserId,
        row.referrerName,
        row.referredUserId,
        row.referredName,
        row.branchName,
        row.status,
        row.reviewStatus,
        row.paymentStatus,
        row.purchaseId,
        row.amountInr,
        row.registeredAt,
        row.paidAt,
        row.eligibleAt,
        row.reviewNote,
      ].map(escape).join(","),
    ),
  ];
  return lines.join("\r\n");
}

