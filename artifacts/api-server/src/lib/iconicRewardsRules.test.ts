import assert from "node:assert/strict";
import test from "node:test";
import {
  addCalendarMonths,
  expiryReminderThresholds,
  ICONIC_REWARD_MILESTONE_TOTALS,
  milestoneBonusPoints,
  nextReferralMilestone,
  quoteIconicRewardsRedemption,
  tierForReferralCount,
} from "./iconicRewardsRules";

test("milestone bonuses add to the published cumulative totals", () => {
  let earned = 0;
  for (const [rawCount, total] of Object.entries(ICONIC_REWARD_MILESTONE_TOTALS)) {
    const count = Number(rawCount);
    earned += (count - (count - 10)) * 500;
    earned += milestoneBonusPoints(count);
    assert.equal(earned, total);
  }
});

test("tiers and next milestone follow successful referral thresholds", () => {
  assert.equal(tierForReferralCount(9).key, "member");
  assert.equal(tierForReferralCount(10).key, "silver");
  assert.equal(tierForReferralCount(49).key, "gold");
  assert.equal(tierForReferralCount(50).key, "platinum");
  assert.equal(tierForReferralCount(100).key, "iconic");
  assert.equal(nextReferralMilestone(50), 60);
  assert.equal(nextReferralMilestone(100), null);
});

test("redemption converts 10 points to ₹1 and enforces the 20% cap", () => {
  assert.deepEqual(
    quoteIconicRewardsRedemption({
      invoiceAfterDiscountsInr: 10_000,
      requestedPoints: 9_000,
      availablePoints: 8_000,
    }),
    { points: 2_000, amountInr: 200, maxPoints: 2_000, maxDiscountInr: 200 },
  );
  assert.equal(
    quoteIconicRewardsRedemption({
      invoiceAfterDiscountsInr: 80,
      requestedPoints: 800,
      availablePoints: 800,
    }).amountInr,
    16,
  );
});

test("calendar expiry handles leap days and month-end dates", () => {
  assert.equal(
    addCalendarMonths(new Date("2024-02-29T12:00:00.000Z"), 12).toISOString(),
    "2025-02-28T12:00:00.000Z",
  );
  assert.equal(
    addCalendarMonths(new Date("2026-01-31T12:00:00.000Z"), 1).toISOString(),
    "2026-02-28T12:00:00.000Z",
  );
});

test("expiry reminders are due only inside the 30- and 7-day windows", () => {
  assert.deepEqual(expiryReminderThresholds(45), []);
  assert.deepEqual(expiryReminderThresholds(30), [30]);
  assert.deepEqual(expiryReminderThresholds(5), [30, 7]);
  assert.deepEqual(expiryReminderThresholds(-1), []);
});
