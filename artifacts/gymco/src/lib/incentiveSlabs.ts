/**
 * Client copy of the Sales incentive slab maths (server: api-server/src/lib/incentiveSlabs.ts).
 * Used by the Incentives Lab calculator; dashboards show the server-calculated figures.
 */
export type IncentiveStructure = { gstPct: number; upTo70Pct: number; below100Pct: number; at100Pct: number; excessPct: number };
export type IncentiveSlab = "up_to_70" | "below_100" | "at_100" | "above_100";
export type IncentiveBreakdown = {
  targetInr: number; salesInr: number; gstPct: number; gstDeductionInr: number;
  basicSalesInr: number; basicTargetInr: number; basicExcessInr: number; achievementPct: number;
  slab: IncentiveSlab; slabRatePct: number; targetIncentiveInr: number; excessIncentiveInr: number; totalIncentiveInr: number;
};

export const DEFAULT_INCENTIVE_STRUCTURE: IncentiveStructure = { gstPct: 5, upTo70Pct: 0.5, below100Pct: 1, at100Pct: 2, excessPct: 3 };

export const SLAB_LABEL: Record<IncentiveSlab, string> = {
  up_to_70: "Up to 70%",
  below_100: "Above 70% – below 100%",
  at_100: "At 100%",
  above_100: "Above 100%",
};

export function calculateSlabIncentive(targetInr: number | null, salesInr: number, s: IncentiveStructure): IncentiveBreakdown | null {
  if (targetInr === null || !(targetInr > 0)) return null;
  const sales = Math.max(0, salesInr || 0);
  const divisor = 1 + s.gstPct / 100;
  const basicSales = sales / divisor;
  const basicTarget = targetInr / divisor;
  const achievement = (sales / targetInr) * 100;
  const basicExcess = Math.max(basicSales - basicTarget, 0);
  let slab: IncentiveSlab; let rate: number; let onTarget: number; let onExcess = 0;
  if (achievement <= 70) { slab = "up_to_70"; rate = s.upTo70Pct; onTarget = basicSales * rate / 100; }
  else if (achievement < 100) { slab = "below_100"; rate = s.below100Pct; onTarget = basicSales * rate / 100; }
  else { slab = achievement > 100 ? "above_100" : "at_100"; rate = s.at100Pct; onTarget = basicTarget * rate / 100; onExcess = basicExcess * s.excessPct / 100; }
  return {
    targetInr, salesInr: sales, gstPct: s.gstPct, gstDeductionInr: Math.round(sales - basicSales),
    basicSalesInr: Math.round(basicSales), basicTargetInr: Math.round(basicTarget), basicExcessInr: Math.round(basicExcess),
    achievementPct: Math.round(achievement * 100) / 100, slab, slabRatePct: rate,
    targetIncentiveInr: Math.round(onTarget), excessIncentiveInr: Math.round(onExcess), totalIncentiveInr: Math.round(onTarget + onExcess),
  };
}

export const inr = (v: number) => `₹${Math.round(v || 0).toLocaleString("en-IN")}`;
export const pct = (v: number) => `${Number.isInteger(v) ? v : Number(v.toFixed(2))}%`;
