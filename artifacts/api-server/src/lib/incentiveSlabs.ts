import { z } from "zod/v4";
import { pool } from "@workspace/db";

/**
 * Iconic Fitness Sales incentive slabs (admin "Incentives Lab").
 * All maths runs on GST-exclusive amounts: basic = gross ÷ (1 + GST%).
 *  - achievement ≤ 70%        → upTo70Pct of basic sales
 *  - 70% < achievement < 100% → below100Pct of basic sales
 *  - achievement ≥ 100%       → at100Pct of basic target + excessPct of basic sales above target
 * Code default lives here; the single settings row is created on the first admin save.
 */
export const incentiveStructureSchema = z.object({
  gstPct: z.number().min(0).max(40),
  upTo70Pct: z.number().min(0).max(50),
  below100Pct: z.number().min(0).max(50),
  at100Pct: z.number().min(0).max(50),
  excessPct: z.number().min(0).max(50),
}).strict();
export type IncentiveStructure = z.infer<typeof incentiveStructureSchema>;

export const DEFAULT_INCENTIVE_STRUCTURE: IncentiveStructure = {
  gstPct: 5, upTo70Pct: 0.5, below100Pct: 1, at100Pct: 2, excessPct: 3,
};

let ensured: Promise<void> | null = null;
function ensureTable(): Promise<void> {
  ensured ??= pool.query(`CREATE TABLE IF NOT EXISTS incentive_structure_settings (
      id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      config jsonb NOT NULL,
      updated_by text NOT NULL DEFAULT '',
      updated_at timestamptz NOT NULL DEFAULT now()
    )`).then(() => undefined).catch((error) => { ensured = null; throw error; });
  return ensured;
}

export async function getIncentiveStructure(): Promise<IncentiveStructure & { updatedAt: string | null; updatedBy: string }> {
  await ensureTable();
  const row = (await pool.query(`SELECT config, updated_by, updated_at FROM incentive_structure_settings WHERE id = 1`)).rows[0];
  const parsed = row ? incentiveStructureSchema.safeParse(row.config) : null;
  return {
    ...(parsed?.success ? parsed.data : DEFAULT_INCENTIVE_STRUCTURE),
    updatedAt: row ? new Date(row.updated_at).toISOString() : null,
    updatedBy: row?.updated_by ?? "",
  };
}

export async function saveIncentiveStructure(config: IncentiveStructure, updatedBy: string): Promise<void> {
  await ensureTable();
  await pool.query(`INSERT INTO incentive_structure_settings (id, config, updated_by, updated_at) VALUES (1, $1::jsonb, $2, now())
    ON CONFLICT (id) DO UPDATE SET config = EXCLUDED.config, updated_by = EXCLUDED.updated_by, updated_at = now()`,
  [JSON.stringify(config), updatedBy]);
}

export type IncentiveSlab = "up_to_70" | "below_100" | "at_100" | "above_100";
export type IncentiveBreakdown = {
  targetInr: number;
  salesInr: number;
  gstPct: number;
  gstDeductionInr: number;
  basicSalesInr: number;
  basicTargetInr: number;
  basicExcessInr: number;
  achievementPct: number;
  slab: IncentiveSlab;
  slabRatePct: number;
  targetIncentiveInr: number;
  excessIncentiveInr: number;
  totalIncentiveInr: number;
};

/** Null when no (positive) target is set. Rounds only the displayed amounts. */
export function calculateSlabIncentive(input: { targetInr: number | null; salesInr: number; structure: IncentiveStructure }): IncentiveBreakdown | null {
  const { targetInr, structure } = input;
  if (targetInr === null || !(targetInr > 0)) return null;
  const salesInr = Math.max(0, input.salesInr || 0);
  const divisor = 1 + structure.gstPct / 100;
  const basicSales = salesInr / divisor;
  const basicTarget = targetInr / divisor;
  const achievement = (salesInr / targetInr) * 100;
  let slab: IncentiveSlab;
  let rate: number;
  let onTarget: number;
  let onExcess = 0;
  const basicExcess = Math.max(basicSales - basicTarget, 0);
  if (achievement <= 70) { slab = "up_to_70"; rate = structure.upTo70Pct; onTarget = basicSales * rate / 100; }
  else if (achievement < 100) { slab = "below_100"; rate = structure.below100Pct; onTarget = basicSales * rate / 100; }
  else {
    slab = achievement > 100 ? "above_100" : "at_100";
    rate = structure.at100Pct;
    onTarget = basicTarget * rate / 100;
    onExcess = basicExcess * structure.excessPct / 100;
  }
  return {
    targetInr,
    salesInr,
    gstPct: structure.gstPct,
    gstDeductionInr: Math.round(salesInr - basicSales),
    basicSalesInr: Math.round(basicSales),
    basicTargetInr: Math.round(basicTarget),
    basicExcessInr: Math.round(basicExcess),
    achievementPct: Math.round(achievement * 100) / 100,
    slab,
    slabRatePct: rate,
    targetIncentiveInr: Math.round(onTarget),
    excessIncentiveInr: Math.round(onExcess),
    totalIncentiveInr: Math.round(onTarget + onExcess),
  };
}
