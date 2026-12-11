import { z } from "zod/v4";

/**
 * Iconic People performance management: role scorecards, targets, appraisals.
 * Scorecard measures are configured by authorised users (stored in the DB);
 * the only maths here is the generic weighted score of target vs achievement.
 */
export const SCORECARD_ROLES = [
  { key: "general_trainer", label: "General Trainer" },
  { key: "personal_trainer", label: "Personal Trainer" },
  { key: "member_coordinator", label: "Member Coordinator" },
  { key: "fitness_manager", label: "Fitness Manager" },
  { key: "club_manager", label: "Club Manager" },
  { key: "coo", label: "COO" },
  { key: "vp", label: "VP" },
  { key: "md", label: "MD" },
] as const;
export type ScorecardRole = (typeof SCORECARD_ROLES)[number]["key"];
export const SCORECARD_ROLE_KEYS = SCORECARD_ROLES.map((r) => r.key) as [ScorecardRole, ...ScorecardRole[]];

export const measureSchema = z.object({
  key: z.string().trim().regex(/^[a-z0-9_]{2,40}$/, "Use lowercase letters, numbers and underscores."),
  label: z.string().trim().min(2).max(80),
  unit: z.enum(["count", "inr", "percent", "rating"]),
  target: z.number().min(0).max(1_000_000_000).nullable(),
  weight: z.number().min(0).max(100),
}).strict();
export type ScorecardMeasure = z.infer<typeof measureSchema>;

export const scorecardBodySchema = z.object({
  measures: z.array(measureSchema).max(20).refine(
    (list) => new Set(list.map((m) => m.key)).size === list.length,
    "Each measure needs a unique key.",
  ),
}).strict();

export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a YYYY-MM month.");
export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date.");

export const dailyReportBodySchema = z.object({
  reportDate: dateSchema,
  summary: z.string().trim().min(3).max(2000),
  tasks: z.array(z.object({
    title: z.string().trim().min(1).max(200),
    done: z.boolean(),
  }).strict()).max(30),
  blockers: z.string().trim().max(1000).default(""),
}).strict();

export const dailyReviewBodySchema = z.object({
  decision: z.enum(["approved", "returned"]),
  note: z.string().trim().max(1000).default(""),
}).strict();

export const targetsBodySchema = z.object({
  month: monthSchema,
  scopeType: z.enum(["branch", "employee"]),
  gymId: z.number().int().positive().nullable(),
  staffId: z.number().int().positive().nullable(),
  targets: z.array(z.object({
    measureKey: z.string().trim().regex(/^[a-z0-9_]{2,40}$/),
    value: z.number().min(0).max(1_000_000_000).nullable(),
  }).strict()).max(40),
}).strict().refine(
  (b) => b.scopeType === "branch" ? b.gymId !== null && b.staffId === null : b.staffId !== null,
  "Branch targets need a branch; employee targets need an employee.",
);

export const appraisalBodySchema = z.object({
  staffId: z.number().int().positive(),
  month: monthSchema,
  achievements: z.record(z.string(), z.number().min(0).max(1_000_000_000).nullable()),
  managerComment: z.string().trim().max(3000).default(""),
  status: z.enum(["draft", "submitted", "finalized"]),
}).strict();

export const incentiveDecisionBodySchema = z.object({
  month: monthSchema,
  decision: z.enum(["approved", "rejected"]),
  note: z.string().trim().max(1000).default(""),
}).strict();

export const roleAssignBodySchema = z.object({
  scorecardRole: z.enum(SCORECARD_ROLE_KEYS).nullable(),
}).strict();

export type MeasureResult = ScorecardMeasure & { achieved: number | null; attainmentPct: number | null };

/**
 * Generic weighted score: each measure contributes weight × min(achieved / target, 1).
 * Measures without a positive target or an achievement are excluded (not counted as zero).
 */
export function scoreAppraisal(
  measures: ScorecardMeasure[],
  targets: Record<string, number | null | undefined>,
  achievements: Record<string, number | null | undefined>,
): { results: MeasureResult[]; overallScore: number | null } {
  let weighted = 0;
  let weightTotal = 0;
  const results = measures.map((m) => {
    const target = targets[m.key] ?? m.target ?? null;
    const achieved = achievements[m.key] ?? null;
    const attainment = target !== null && target > 0 && achieved !== null ? achieved / target : null;
    if (attainment !== null && m.weight > 0) {
      weighted += m.weight * Math.min(attainment, 1);
      weightTotal += m.weight;
    }
    return {
      ...m,
      target,
      achieved,
      attainmentPct: attainment === null ? null : Math.round(attainment * 10000) / 100,
    };
  });
  return {
    results,
    overallScore: weightTotal > 0 ? Math.round((weighted / weightTotal) * 10000) / 100 : null,
  };
}

/** Month window in IST: [start, end). */
export function istMonthWindow(month: string): { start: Date; end: Date } {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return { start: new Date(`${month}-01T00:00:00+05:30`), end: new Date(`${next}-01T00:00:00+05:30`) };
}

export function istMonthNow(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now).slice(0, 7);
}

/** Strip money fields from incentive / sales rows for viewers without salary access. */
export function redactMoney<T extends Record<string, unknown>>(row: T, salaryAccess: boolean): T {
  if (salaryAccess) return row;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = /(inr|amount|breakdown|salary)/i.test(k) ? null : v;
  }
  return out as T;
}
