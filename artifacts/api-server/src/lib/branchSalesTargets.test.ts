import test from "node:test";
import assert from "node:assert/strict";
import { branchSalesTargetMetrics } from "./branchSalesTargets";

test("branch metrics calculate progress, remaining target, and configured earnings", () => {
  assert.deepEqual(
    branchSalesTargetMetrics({
      salesInr: 75_000,
      targetInr: 100_000,
      incentiveRatePct: 5,
    }),
    {
      achievementPct: 75,
      remainingTargetInr: 25_000,
      incentiveEarningsInr: 3_750,
    },
  );
});

test("branch metrics clamp remaining target after the target is exceeded", () => {
  assert.deepEqual(
    branchSalesTargetMetrics({
      salesInr: 125_000,
      targetInr: 100_000,
      incentiveRatePct: 0,
    }),
    {
      achievementPct: 125,
      remainingTargetInr: 0,
      incentiveEarningsInr: 0,
    },
  );
});

test("missing branch configuration leaves target-derived values unavailable", () => {
  assert.deepEqual(
    branchSalesTargetMetrics({
      salesInr: 50_000,
      targetInr: null,
      incentiveRatePct: null,
    }),
    {
      achievementPct: null,
      remainingTargetInr: null,
      incentiveEarningsInr: null,
    },
  );
});
