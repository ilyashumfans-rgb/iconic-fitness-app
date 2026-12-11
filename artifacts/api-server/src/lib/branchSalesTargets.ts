export function branchSalesTargetMetrics(input: {
  salesInr: number;
  targetInr: number | null;
  incentiveRatePct: number | null;
}): {
  achievementPct: number | null;
  remainingTargetInr: number | null;
  incentiveEarningsInr: number | null;
} {
  const targetInr = input.targetInr;
  const incentiveRatePct = input.incentiveRatePct;
  if (targetInr === null || incentiveRatePct === null) {
    return {
      achievementPct: null,
      remainingTargetInr: null,
      incentiveEarningsInr: null,
    };
  }
  return {
    achievementPct: Math.round((input.salesInr / targetInr) * 100),
    remainingTargetInr: Math.max(targetInr - input.salesInr, 0),
    incentiveEarningsInr: Math.round(
      (input.salesInr * incentiveRatePct) / 100,
    ),
  };
}
