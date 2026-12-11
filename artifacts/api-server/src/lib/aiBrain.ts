import { pool } from "@workspace/db";
import { callStats } from "./aiCallStore";
import { supportStats } from "./aiSupport";
import { centralPanelDateWindow } from "../routes/centralPanel";
import { buildPulse, toRenewalGym } from "../routes/branchPulse";
import { buildClientRenewalsDashboard } from "./clientRenewalStore";
import { ensureMemberBillsTable } from "./memberBills";
import { ensureMessagingTables } from "./messaging";
import { calculateSlabIncentive, getIncentiveStructure } from "./incentiveSlabs";

/**
 * Iconic AI Brain — read-only, admin-scoped data tools. Every function returns
 * minimized aggregates and short lists (names + branch, never phone numbers),
 * and states the branch scope and IST date range it covers so the assistant
 * can quote them. No function here writes data.
 */

export const AI_BRAIN_RANGES = ["today", "week", "month", "all_time"] as const;
export type AiBrainRange = (typeof AI_BRAIN_RANGES)[number];
export const AI_BRAIN_MODULES = [
  "lead_generation",
  "lead_distribution",
  "ai_calling",
  "whatsapp_automation",
  "sales_intelligence",
  "membership_management",
  "customer_support",
  "retention_agent",
  "employee_performance",
  "md_dashboard",
] as const;
export type AiBrainModule = (typeof AI_BRAIN_MODULES)[number];

const OPEN_STATUSES = ["new", "contacted", "qualified"];
const LIST_LIMIT = 10;

type Gym = { id: number; name: string; slug: string; area: string | null; yoactivBranchId: number | null; city: string };

export type Scope = { branch: string; gymIds: number[]; gyms: Gym[] };

const istDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);

export function istMonth(now = new Date()): string {
  return istDate(now).slice(0, 7);
}

export function monthWindow(month: string): { start: Date; end: Date } {
  const [year, m] = month.split("-").map(Number);
  const next = m === 12 ? `${year! + 1}-01` : `${year}-${String(m! + 1).padStart(2, "0")}`;
  return { start: new Date(`${month}-01T00:00:00+05:30`), end: new Date(`${next}-01T00:00:00+05:30`) };
}

/** Human description of an IST range, e.g. "1 Dec 2026 – 9 Dec 2026 (IST)". */
export function describeRange(range: AiBrainRange, now = new Date()): string {
  if (range === "all_time") return "All time (IST)";
  const { start } = centralPanelDateWindow(range, now);
  const fmt = (d: Date) => d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
  return start && range !== "today" ? `${fmt(start)} – ${fmt(now)} (IST)` : `${fmt(now)} (IST)`;
}

function describeMonth(month: string): string {
  const { start } = monthWindow(month);
  return `${start.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", month: "long", year: "numeric" })} (IST)`;
}

export function parseRange(value: unknown): AiBrainRange {
  return typeof value === "string" && (AI_BRAIN_RANGES as readonly string[]).includes(value) ? (value as AiBrainRange) : "month";
}

export function parseMonth(value: unknown): string {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : istMonth();
}

export async function listBranches(): Promise<Gym[]> {
  const result = await pool.query<{ id: number; name: string; slug: string; area: string | null; yoactiv_branch_id: number | null; city: string | null }>(
    `SELECT id, name, slug, area, yoactiv_branch_id, city FROM gyms ORDER BY name`,
  );
  return result.rows.map((row) => ({
    id: row.id, name: row.name.trim(), slug: row.slug, area: row.area, yoactivBranchId: row.yoactiv_branch_id, city: row.city ?? "",
  }));
}

/** Resolve a branch filter (id or case-insensitive name fragment). Unknown → null. */
export async function resolveScope(gymId?: number | null, branchName?: string | null): Promise<Scope | null> {
  const gyms = await listBranches();
  if (gymId) {
    const gym = gyms.find((g) => g.id === gymId);
    return gym ? { branch: gym.name, gymIds: [gym.id], gyms: [gym] } : null;
  }
  const needle = branchName?.trim().toLowerCase();
  if (needle) {
    const matches = gyms.filter((g) => g.name.toLowerCase().includes(needle) || (g.area ?? "").toLowerCase().includes(needle));
    if (matches.length === 0) return null;
    return { branch: matches.map((g) => g.name).join(", "), gymIds: matches.map((g) => g.id), gyms: matches };
  }
  return { branch: "All branches", gymIds: gyms.map((g) => g.id), gyms };
}

const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 1000) / 10 : null);

// ── Lead generation ─────────────────────────────────────────────────────────
export async function leadOverview(scope: Scope, range: AiBrainRange) {
  const { start, end } = centralPanelDateWindow(range);
  const params = [scope.gymIds, start, end];
  const where = `gym_id = ANY($1::int[]) AND ($2::timestamptz IS NULL OR created_at >= $2) AND ($3::timestamptz IS NULL OR created_at < $3)`;
  const [byStatus, bySource, byBranch, noBranch] = await Promise.all([
    pool.query<{ status: string; n: number }>(`SELECT status, count(*)::int AS n FROM leads WHERE ${where} GROUP BY status`, params),
    pool.query<{ source: string; n: number; converted: number }>(
      `SELECT COALESCE(NULLIF(split_part(source, ':', 1), ''), 'unknown') AS source, count(*)::int AS n,
              count(*) FILTER (WHERE status = 'converted')::int AS converted
         FROM leads WHERE ${where} GROUP BY 1 ORDER BY n DESC LIMIT 12`, params),
    pool.query<{ gym_id: number; n: number; converted: number; open: number }>(
      `SELECT gym_id, count(*)::int AS n, count(*) FILTER (WHERE status = 'converted')::int AS converted,
              count(*) FILTER (WHERE status = ANY($4::text[]))::int AS open
         FROM leads WHERE ${where} GROUP BY gym_id`, [...params, OPEN_STATUSES]),
    scope.branch === "All branches"
      ? pool.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM leads WHERE gym_id IS NULL AND ($1::timestamptz IS NULL OR created_at >= $1) AND ($2::timestamptz IS NULL OR created_at < $2)`,
          [start, end])
      : Promise.resolve({ rows: [{ n: 0 }] }),
  ]);
  const status = Object.fromEntries(byStatus.rows.map((r) => [r.status, r.n]));
  const total = byStatus.rows.reduce((s, r) => s + r.n, 0);
  const converted = status.converted ?? 0;
  const branchName = new Map(scope.gyms.map((g) => [g.id, g.name]));
  return {
    branch: scope.branch,
    period: describeRange(range),
    totalLeads: total,
    leadsWithoutBranch: noBranch.rows[0]?.n ?? 0,
    byStatus: status,
    conversionPct: pct(converted, total),
    bySource: bySource.rows.map((r) => ({ source: r.source, leads: r.n, converted: r.converted, conversionPct: pct(r.converted, r.n) })),
    byBranch: byBranch.rows
      .map((r) => ({ branch: branchName.get(r.gym_id) ?? `#${r.gym_id}`, leads: r.n, open: r.open, converted: r.converted, conversionPct: pct(r.converted, r.n) }))
      .sort((a, b) => b.leads - a.leads),
  };
}

// ── Lead distribution ───────────────────────────────────────────────────────
export async function leadDistribution(scope: Scope, staleDays = 3) {
  const days = Math.min(60, Math.max(1, Math.round(staleDays)));
  const [byBranch, oldest] = await Promise.all([
    pool.query<{ gym_id: number; open: number; unassigned: number; stale: number }>(
      `SELECT gym_id, count(*)::int AS open,
              count(*) FILTER (WHERE assigned_staff_id IS NULL AND COALESCE(assigned_to, '') = '' AND COALESCE(NULLIF(trim(partner_enquiry->>'assignee'), ''), '') = '')::int AS unassigned,
              count(*) FILTER (WHERE updated_at < now() - make_interval(days => $3))::int AS stale
         FROM leads WHERE gym_id = ANY($1::int[]) AND status = ANY($2::text[]) GROUP BY gym_id`,
      [scope.gymIds, OPEN_STATUSES, days]),
    pool.query<{ name: string; gym_id: number; status: string; created_at: Date; updated_at: Date }>(
      `SELECT name, gym_id, status, created_at, updated_at FROM leads
        WHERE gym_id = ANY($1::int[]) AND status = ANY($2::text[])
          AND assigned_staff_id IS NULL AND COALESCE(assigned_to, '') = '' AND COALESCE(NULLIF(trim(partner_enquiry->>'assignee'), ''), '') = ''
        ORDER BY created_at ASC LIMIT $3`,
      [scope.gymIds, OPEN_STATUSES, LIST_LIMIT]),
  ]);
  const branchName = new Map(scope.gyms.map((g) => [g.id, g.name]));
  const rows = byBranch.rows
    .map((r) => ({ branch: branchName.get(r.gym_id) ?? `#${r.gym_id}`, openLeads: r.open, unassigned: r.unassigned, staleOpen: r.stale }))
    .sort((a, b) => b.unassigned + b.staleOpen - (a.unassigned + a.staleOpen));
  const ageDays = (d: Date) => Math.floor((Date.now() - d.getTime()) / 86_400_000);
  return {
    branch: scope.branch,
    period: `Open leads as of ${describeRange("today")}; stale = no update for ${days}+ days`,
    staleDays: days,
    totals: {
      openLeads: rows.reduce((s, r) => s + r.openLeads, 0),
      unassigned: rows.reduce((s, r) => s + r.unassigned, 0),
      staleOpen: rows.reduce((s, r) => s + r.staleOpen, 0),
    },
    byBranch: rows,
    oldestUnassigned: oldest.rows.map((r) => ({
      name: r.name, branch: branchName.get(r.gym_id) ?? "", status: r.status, ageDays: ageDays(r.created_at), lastUpdateDaysAgo: ageDays(r.updated_at),
    })),
  };
}

// ── Sales intelligence (branch targets) ─────────────────────────────────────
async function salesByGym(gymIds: number[], start: Date, end: Date): Promise<Map<number, { onlineInr: number; deskInr: number }>> {
  await ensureMemberBillsTable();
  const result = await pool.query<{ gym_id: number; online: number; desk: number }>(
    `SELECT gym_id, sum(online)::float8 AS online, sum(desk)::float8 AS desk FROM (
       SELECT gym_id, amount_inr AS online, 0 AS desk FROM package_bookings WHERE status = 'paid' AND paid_at >= $2 AND paid_at < $3 AND gym_id = ANY($1::int[])
       UNION ALL SELECT gym_id, amount_inr, 0 FROM trainer_bookings WHERE status = 'paid' AND paid_at >= $2 AND paid_at < $3 AND gym_id = ANY($1::int[])
       UNION ALL SELECT gym_id, 0, paid_inr FROM member_bills WHERE paid_inr > 0 AND trainer_booking_id IS NULL AND created_at >= $2 AND created_at < $3 AND gym_id = ANY($1::int[])
     ) s GROUP BY gym_id`,
    [gymIds, start, end],
  );
  return new Map(result.rows.map((r) => [r.gym_id, { onlineInr: Math.round(r.online), deskInr: Math.round(r.desk) }]));
}

export async function salesTargets(scope: Scope, month: string) {
  const { start, end } = monthWindow(month);
  const [sales, targets, leads] = await Promise.all([
    salesByGym(scope.gymIds, start, end),
    pool.query<{ gym_id: number; target_inr: number }>(
      `SELECT gym_id, target_inr FROM branch_sales_targets WHERE month = $1 AND gym_id = ANY($2::int[])`, [month, scope.gymIds]),
    pool.query<{ gym_id: number; n: number; converted: number }>(
      `SELECT gym_id, count(*)::int AS n, count(*) FILTER (WHERE status = 'converted')::int AS converted
         FROM leads WHERE gym_id = ANY($1::int[]) AND created_at >= $2 AND created_at < $3 GROUP BY gym_id`,
      [scope.gymIds, start, end]),
  ]);
  const targetByGym = new Map(targets.rows.map((r) => [r.gym_id, r.target_inr]));
  const leadsByGym = new Map(leads.rows.map((r) => [r.gym_id, r]));
  // Month-elapsed pace so "behind target" accounts for days left in the month.
  const daysInMonth = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  const elapsed = Math.min(daysInMonth, Math.max(1, Math.ceil((Date.now() - start.getTime()) / 86_400_000)));
  const rows = scope.gyms.map((gym) => {
    const s = sales.get(gym.id) ?? { onlineInr: 0, deskInr: 0 };
    const salesInr = s.onlineInr + s.deskInr;
    const targetInr = targetByGym.get(gym.id) ?? null;
    const expectedByNow = targetInr ? Math.round((targetInr * elapsed) / daysInMonth) : null;
    const l = leadsByGym.get(gym.id);
    return {
      branch: gym.name,
      salesInr,
      onlineSalesInr: s.onlineInr,
      deskCollectionsInr: s.deskInr,
      targetInr,
      achievementPct: targetInr ? pct(salesInr, targetInr) : null,
      gapToTargetInr: targetInr ? Math.max(targetInr - salesInr, 0) : null,
      behindPaceInr: expectedByNow !== null ? Math.max(expectedByNow - salesInr, 0) : null,
      leads: l?.n ?? 0,
      conversions: l?.converted ?? 0,
      leadConversionPct: pct(l?.converted ?? 0, l?.n ?? 0),
    };
  });
  const withTarget = rows.filter((r) => r.targetInr !== null);
  const totalSales = rows.reduce((s, r) => s + r.salesInr, 0);
  const totalTarget = withTarget.reduce((s, r) => s + (r.targetInr ?? 0), 0);
  return {
    branch: scope.branch,
    period: describeMonth(month),
    month,
    monthProgress: `${elapsed} of ${daysInMonth} days elapsed`,
    note: "Sales = paid online membership + PT bookings + desk bill collections in the month. Branches without a target show null achievement.",
    totals: { salesInr: totalSales, targetInr: totalTarget || null, achievementPct: totalTarget ? pct(withTarget.reduce((s, r) => s + r.salesInr, 0), totalTarget) : null },
    branchesWithoutTarget: rows.filter((r) => r.targetInr === null).map((r) => r.branch),
    byBranch: rows.sort((a, b) => (a.achievementPct ?? 999) - (b.achievementPct ?? 999)),
  };
}

// ── Employee performance (Incentives Lab slabs) ─────────────────────────────
export async function staffPerformance(scope: Scope, month: string, limit = 25) {
  const { start, end } = monthWindow(month);
  await ensureMemberBillsTable();
  const [staff, targets, online, desk, leads, structure] = await Promise.all([
    pool.query<{ id: number; name: string; gym_id: number | null; staff_category: string | null }>(
      `SELECT id, name, gym_id, staff_category FROM staff WHERE is_active AND archived_at IS NULL AND gym_id = ANY($1::int[])`, [scope.gymIds]),
    pool.query<{ staff_id: number; target_inr: number }>(`SELECT staff_id, target_inr FROM staff_sales_targets WHERE month = $1`, [month]),
    pool.query<{ staff_id: number; total: number }>(
      `SELECT COALESCE(incentive_staff_id, enrolled_by_staff_id) AS staff_id, sum(amount_inr)::float8 AS total FROM package_bookings
        WHERE status = 'paid' AND paid_at >= $1 AND paid_at < $2 AND COALESCE(incentive_staff_id, enrolled_by_staff_id) IS NOT NULL GROUP BY 1`, [start, end]),
    pool.query<{ staff_id: number; total: number }>(
      `SELECT created_by_staff_id AS staff_id, sum(paid_inr)::float8 AS total FROM member_bills
        WHERE created_by_staff_id IS NOT NULL AND paid_inr > 0 AND created_at >= $1 AND created_at < $2 GROUP BY 1`, [start, end]),
    pool.query<{ staff_id: number; assigned: number; converted: number; open: number }>(
      `SELECT assigned_staff_id AS staff_id, count(*)::int AS assigned,
              count(*) FILTER (WHERE status = 'converted')::int AS converted,
              count(*) FILTER (WHERE status = ANY($3::text[]))::int AS open
         FROM leads WHERE assigned_staff_id IS NOT NULL AND COALESCE(assigned_at, created_at) >= $1 AND COALESCE(assigned_at, created_at) < $2 GROUP BY 1`,
      [start, end, OPEN_STATUSES]),
    getIncentiveStructure(),
  ]);
  const map = <T extends { staff_id: number }>(rows: T[]) => new Map(rows.map((r) => [r.staff_id, r]));
  const t = map(targets.rows), o = map(online.rows), d = map(desk.rows), l = map(leads.rows);
  const branchName = new Map(scope.gyms.map((g) => [g.id, g.name]));
  const rows = staff.rows.map((s) => {
    const salesInr = Math.round((o.get(s.id)?.total ?? 0) + (d.get(s.id)?.total ?? 0));
    const targetInr = t.get(s.id)?.target_inr ?? null;
    const slab = calculateSlabIncentive({ targetInr, salesInr, structure });
    const lead = l.get(s.id);
    return {
      name: s.name,
      branch: branchName.get(s.gym_id ?? 0) ?? "",
      category: s.staff_category ?? "",
      salesInr,
      targetInr,
      achievementPct: slab?.achievementPct ?? null,
      incentiveSlab: slab?.slab ?? null,
      estimatedIncentiveInr: slab?.totalIncentiveInr ?? null,
      leadsAssigned: lead?.assigned ?? 0,
      leadsConverted: lead?.converted ?? 0,
      leadsStillOpen: lead?.open ?? 0,
      leadConversionPct: pct(lead?.converted ?? 0, lead?.assigned ?? 0),
    };
  });
  rows.sort((a, b) => b.salesInr - a.salesInr || b.leadsConverted - a.leadsConverted);
  return {
    branch: scope.branch,
    period: describeMonth(month),
    note: "Sales = paid online memberships attributed to the staff member + desk bills they recorded. Incentive uses the admin Incentives Lab slabs on GST-exclusive amounts.",
    activeStaff: rows.length,
    staffWithSales: rows.filter((r) => r.salesInr > 0).length,
    staffWithoutTarget: rows.filter((r) => r.targetInr === null).length,
    staff: rows.slice(0, Math.min(100, Math.max(1, limit))),
  };
}

// ── Membership management ───────────────────────────────────────────────────
export async function membershipRenewals(scope: Scope) {
  const data = await buildClientRenewalsDashboard({
    gyms: scope.gyms.map(toRenewalGym), status: "all", view: "current", page: 1, pageSize: 50_000,
  });
  const due = data.rows
    .filter((r) => r.daysRemaining !== null && r.daysRemaining >= 0 && r.daysRemaining <= 7 && r.renewalStatus !== "renewed")
    .sort((a, b) => (a.daysRemaining ?? 0) - (b.daysRemaining ?? 0));
  return {
    branch: scope.branch,
    period: `Current memberships as of ${describeRange("today")}`,
    summary: data.summary,
    byBranch: data.branchPerformance
      .map((b) => ({
        branch: b.gymName, dueIn30DaysOrExpired: b.totalDue, renewed: b.successfulRenewals, renewalConversionPct: b.conversionPercent,
        pendingPayments: b.pendingRenewals, expiredClients: b.expiredClients, renewalRevenueInr: b.revenueInr,
      }))
      .filter((b) => b.dueIn30DaysOrExpired > 0)
      .sort((a, b) => b.dueIn30DaysOrExpired - a.dueIn30DaysOrExpired),
    expiringNext7Days: due.slice(0, LIST_LIMIT).map((r) => ({
      name: r.name, branch: r.gymName, plan: r.membership.planName, expiryDate: r.membership.expiryDate, daysLeft: r.daysRemaining,
      assignedEmployee: r.assignedEmployee, followUpOverdue: r.overdueFollowup,
    })),
  };
}

// ── Retention ───────────────────────────────────────────────────────────────
export async function retention(scope: Scope, inactiveDays = 14) {
  const days = Math.min(90, Math.max(3, Math.round(inactiveDays)));
  const pulse = await buildPulse(scope.gyms.map(toRenewalGym), days);
  return {
    branch: scope.branch,
    period: `As of ${describeRange("today")}; inactive = current member with no check-in for ${days}+ days`,
    inactiveDays: days,
    checkinsToday: pulse.checkinsToday,
    inactiveMembers: pulse.irregular.count,
    note: "Check-ins come from front-desk check-ins and app check-ins. A branch that does not record check-ins will show all its members as inactive.",
    inactiveByBranch: Object.entries(pulse.irregular.byGym ?? {}).map(([branch, count]) => ({ branch, count })).sort((a, b) => b.count - a.count),
    longestInactive: pulse.irregular.rows.slice(0, LIST_LIMIT).map((r) => ({
      name: r.name, branch: r.gymName, lastCheckIn: r.lastCheckinAt ? istDate(new Date(r.lastCheckinAt)) : "never recorded",
    })),
    ongoingPtTrials: pulse.ongoingPtTrials.count,
  };
}

// ── WhatsApp / messaging delivery ───────────────────────────────────────────
export async function messagingDelivery(range: AiBrainRange) {
  await ensureMessagingTables();
  const { start, end } = centralPanelDateWindow(range);
  const result = await pool.query<{ channel: string; message_type: string; status: string; n: number }>(
    `SELECT channel, message_type, status, count(*)::int AS n FROM lead_messages
      WHERE ($1::timestamptz IS NULL OR created_at >= $1) AND ($2::timestamptz IS NULL OR created_at < $2)
      GROUP BY 1, 2, 3 ORDER BY n DESC`,
    [start, end],
  );
  const total = result.rows.reduce((s, r) => s + r.n, 0);
  const failed = result.rows.filter((r) => r.status === "failed").reduce((s, r) => s + r.n, 0);
  return {
    branch: "All branches",
    period: describeRange(range),
    totalMessages: total,
    failed,
    failureRatePct: pct(failed, total),
    breakdown: result.rows.map((r) => ({ channel: r.channel, type: r.message_type, status: r.status, count: r.n })),
  };
}

// ── MD consolidated summary ─────────────────────────────────────────────────
export async function mdSummary(range: AiBrainRange) {
  const scope = (await resolveScope())!;
  const month = istMonth();
  const [leads, sales, distribution, renewals, ret] = await Promise.all([
    leadOverview(scope, range),
    salesTargets(scope, month),
    leadDistribution(scope),
    membershipRenewals(scope),
    retention(scope),
  ]);
  return {
    branch: "All branches",
    period: `Leads: ${leads.period}; sales & targets: ${sales.period}; renewals and retention as of today (IST)`,
    leads: { total: leads.totalLeads, conversionPct: leads.conversionPct, topSources: leads.bySource.slice(0, 5) },
    sales: { ...sales.totals, monthProgress: sales.monthProgress, furthestBehind: sales.byBranch.filter((b) => b.targetInr !== null).slice(0, 5), branchesWithoutTarget: sales.branchesWithoutTarget.length },
    pipeline: distribution.totals,
    renewals: { due7Days: renewals.summary.due7Days, due30Days: renewals.summary.due30Days, expired: renewals.summary.expiredMemberships, pendingRenewalAmountInr: renewals.summary.pendingRenewalAmountInr },
    retention: { inactiveMembers: ret.inactiveMembers, inactiveDays: ret.inactiveDays, checkinsToday: ret.checkinsToday },
  };
}

export type ModuleStatus = "live" | "partial" | "next_phase";
export const MODULE_STATUS: Record<AiBrainModule, ModuleStatus> = {
  lead_generation: "live",
  lead_distribution: "live",
  ai_calling: "live",
  whatsapp_automation: "live",
  sales_intelligence: "live",
  membership_management: "live",
  customer_support: "live",
  retention_agent: "live",
  employee_performance: "live",
  md_dashboard: "live",
};

/** Data for one module card. Returns null for modules with no data in this phase. */
export async function moduleData(module: AiBrainModule, opts: { range: AiBrainRange; scope: Scope; month: string }): Promise<unknown | null> {
  switch (module) {
    case "lead_generation": return leadOverview(opts.scope, opts.range);
    case "lead_distribution": return leadDistribution(opts.scope);
    case "sales_intelligence": return salesTargets(opts.scope, opts.month);
    case "membership_management": return membershipRenewals(opts.scope);
    case "retention_agent": return retention(opts.scope);
    case "employee_performance": return staffPerformance(opts.scope, opts.month);
    case "md_dashboard": return mdSummary(opts.range);
    case "whatsapp_automation": return messagingDelivery(opts.range);
    case "ai_calling": {
      const all = opts.scope.branch === "All branches";
      return { branch: opts.scope.branch, period: "Last 30 days", ...(await callStats(all ? null : opts.scope.gymIds)) };
    }
    case "customer_support": return { branch: "All branches", period: "Last 30 days", ...(await supportStats(30)) };
    default: return null;
  }
}
