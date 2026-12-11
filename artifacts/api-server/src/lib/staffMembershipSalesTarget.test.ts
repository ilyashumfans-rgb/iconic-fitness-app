import test from "node:test";
import assert from "node:assert/strict";
import { staffMembershipSalesTargetMetrics } from "./staffMembershipSalesTarget";

test("staff target progress and incentive use only attributed membership sales", () => {
  assert.deepEqual(
    staffMembershipSalesTargetMetrics({
      membershipSalesInr: 75_000,
      targetInr: 100_000,
      incentiveRatePct: 5,
    }),
    {
      paidSalesInr: 75_000,
      targetInr: 100_000,
      achievementPct: 75,
      remainingTargetInr: 25_000,
      incentiveRatePct: 5,
      incentiveEarningsInr: 3_750,
    },
  );
});

test("membership target progress remains available without an incentive rate", () => {
  assert.deepEqual(
    staffMembershipSalesTargetMetrics({
      membershipSalesInr: 20_000,
      targetInr: 50_000,
      incentiveRatePct: null,
    }),
    {
      paidSalesInr: 20_000,
      targetInr: 50_000,
      achievementPct: 40,
      remainingTargetInr: 30_000,
      incentiveRatePct: null,
      incentiveEarningsInr: null,
    },
  );
});

test("incentive earnings can be shown when no membership target is configured", () => {
  assert.deepEqual(
    staffMembershipSalesTargetMetrics({
      membershipSalesInr: 20_000,
      targetInr: null,
      incentiveRatePct: 2,
    }),
    {
      paidSalesInr: 20_000,
      targetInr: null,
      achievementPct: null,
      remainingTargetInr: null,
      incentiveRatePct: 2,
      incentiveEarningsInr: 400,
    },
  );
});
