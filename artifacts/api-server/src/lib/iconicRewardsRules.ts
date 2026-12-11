export const ICONIC_REWARDS_PER_REFERRAL = 500;
export const ICONIC_REWARD_VALUE_POINTS = 100;
export const ICONIC_REWARD_VALUE_INR = 10;
export const ICONIC_REWARD_MAX_INVOICE_PERCENT = 20;
export const ICONIC_REWARD_EXPIRY_MONTHS = 12;

export const ICONIC_REWARD_MILESTONE_TOTALS: Readonly<Record<number, number>> = {
  10: 6_000,
  20: 12_500,
  30: 19_500,
  40: 27_000,
  50: 35_000,
  60: 43_500,
  70: 52_500,
  80: 62_000,
  90: 72_000,
  100: 83_000,
};

export const ICONIC_REWARD_MILESTONES = Object.keys(
  ICONIC_REWARD_MILESTONE_TOTALS,
).map(Number);

export const ICONIC_REWARD_TIERS = [
  { key: "silver", label: "Silver Member", color: "#C0C0C0", referrals: 10 },
  { key: "gold", label: "Gold Member", color: "#D6A52B", referrals: 20 },
  { key: "platinum", label: "Platinum Member", color: "#A9B9CB", referrals: 50 },
  { key: "iconic", label: "Iconic Member", color: "#B6FF35", referrals: 100 },
] as const;

export const ICONIC_REWARD_GIFT_MILESTONES = [
  { referrals: 10, name: "T-shirt or shaker" },
  { referrals: 20, name: "Premium gym bag" },
  { referrals: 30, name: "Fitness accessory" },
  { referrals: 50, name: "Wireless headphones" },
  { referrals: 75, name: "Premium travel gift" },
  { referrals: 100, name: "Iconic Ambassador trophy" },
] as const;

export function milestoneBonusPoints(referrals: number): number {
  const total = ICONIC_REWARD_MILESTONE_TOTALS[referrals];
  if (total === undefined) return 0;
  const previousMilestone = [...ICONIC_REWARD_MILESTONES]
    .reverse()
    .find((count) => count < referrals);
  const previousTotal = previousMilestone
    ? ICONIC_REWARD_MILESTONE_TOTALS[previousMilestone]!
    : 0;
  const referralsSincePrevious = previousMilestone
    ? referrals - previousMilestone
    : referrals;
  return total - previousTotal - referralsSincePrevious * ICONIC_REWARDS_PER_REFERRAL;
}

export function tierForReferralCount(referrals: number) {
  return (
    [...ICONIC_REWARD_TIERS]
      .reverse()
      .find((tier) => referrals >= tier.referrals) ?? {
      key: "member",
      label: "Member",
      color: "#B6FF35",
      referrals: 0,
    }
  );
}

export function nextReferralMilestone(referrals: number): number | null {
  return ICONIC_REWARD_MILESTONES.find((count) => count > referrals) ?? null;
}

export function quoteIconicRewardsRedemption(input: {
  invoiceAfterDiscountsInr: number;
  requestedPoints: number;
  availablePoints: number;
}) {
  const invoice = Math.max(0, Math.floor(input.invoiceAfterDiscountsInr));
  const available = Math.max(0, Math.floor(input.availablePoints));
  const requested = Math.max(0, Math.floor(input.requestedPoints));
  const maxDiscountInr = Math.min(
    Math.floor(
      (invoice * ICONIC_REWARD_MAX_INVOICE_PERCENT) / 100,
    ),
    Math.max(0, invoice - 1),
  );
  const maxPoints = Math.floor(maxDiscountInr * ICONIC_REWARD_VALUE_POINTS / ICONIC_REWARD_VALUE_INR);
  const points = Math.floor(
    Math.min(requested, available, maxPoints) /
      (ICONIC_REWARD_VALUE_POINTS / ICONIC_REWARD_VALUE_INR),
  ) * (ICONIC_REWARD_VALUE_POINTS / ICONIC_REWARD_VALUE_INR);
  return {
    points,
    amountInr: (points * ICONIC_REWARD_VALUE_INR) / ICONIC_REWARD_VALUE_POINTS,
    maxPoints:
      Math.floor(
        Math.min(available, maxPoints) /
          (ICONIC_REWARD_VALUE_POINTS / ICONIC_REWARD_VALUE_INR),
      ) * (ICONIC_REWARD_VALUE_POINTS / ICONIC_REWARD_VALUE_INR),
    maxDiscountInr,
  };
}

export function addCalendarMonths(date: Date, months: number): Date {
  const result = new Date(date);
  const originalDay = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(originalDay, lastDay));
  return result;
}

export function expiryReminderThresholds(
  remainingDays: number,
): (7 | 30)[] {
  if (!Number.isFinite(remainingDays) || remainingDays < 0) return [];
  return [30, 7].filter((threshold) => remainingDays <= threshold) as (7 | 30)[];
}
