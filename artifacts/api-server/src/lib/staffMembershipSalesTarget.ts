export function staffMembershipSalesTargetMetrics(input: {
  membershipSalesInr: number;
  targetInr: number | null;
  incentiveRatePct: number | null;
}) {
  const { membershipSalesInr, targetInr, incentiveRatePct } = input;
  return {
    paidSalesInr: membershipSalesInr,
    targetInr,
    achievementPct:
      targetInr !== null && targetInr > 0
        ? Math.round((membershipSalesInr / targetInr) * 100)
        : null,
    remainingTargetInr:
      targetInr === null ? null : Math.max(targetInr - membershipSalesInr, 0),
    incentiveRatePct,
    incentiveEarningsInr:
      incentiveRatePct === null
        ? null
        : Math.round((membershipSalesInr * incentiveRatePct) / 100),
  };
}
