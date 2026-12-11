import { Router, type IRouter, type Request, type Response } from "express";
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import {
  branchSalesTargetsTable,
  db,
  pool,
  gymsTable,
  packageBookingsTable,
  ptAttendanceTable,
  ptMembershipsTable,
  staffSalesTargetsTable,
  staffTable,
  trainerIncentivesTable,
  trainerTargetsTable,
  trainerBookingsTable,
} from "@workspace/db";
import { requireAdmin } from "../lib/adminAuth";
import { ensureMemberServicesSchema } from "../lib/memberServices";
import { ensureTeamTasksSchema } from "./fmDesk";
import { ensureEmployeeDiscountsTable, ensureMemberBillsTable } from "../lib/memberBills";
import {
  listImportedMembershipSalesForGyms,
  listImportedPtSalesForGyms,
} from "../lib/memberDirectoryStore";
import {
  ListAdminStaffSalesSettingsResponse,
  UpdateAdminStaffSalesSettingsBody,
  UpdateAdminStaffSalesSettingsResponse,
} from "@workspace/api-zod";
import {
  hasStaffPermission,
  loadStaffOrUnauthorized,
  requireStaffPermission,
} from "../lib/staffAuth";
import { fetchTrainerEnquiryRows } from "../lib/trainerEnquiryLeads";
import { fetchYoactivMemberList } from "../lib/yoactiv";
import { avatarsByPhone, pickAvatar } from "../lib/memberAvatars";
import { requirePartner, requirePartnerOwner, requirePartnerPerm } from "../lib/partnerAuth";
import { branchSalesTargetMetrics } from "../lib/branchSalesTargets";
import { calculateSlabIncentive, getIncentiveStructure } from "../lib/incentiveSlabs";
import { staffMembershipSalesTargetMetrics } from "../lib/staffMembershipSalesTarget";
import {
  normalizeStaffEmployeeCode,
  staffEmployeeCode,
} from "../lib/staffEmployeeCode";

/**
 * Trainer PT dashboard (per the Iconic Fitness requirements doc):
 * member roster with time-based auto session deduction, revenue / target /
 * incentive dashboards, renewal alerts, and the admin manager view.
 *
 * Session deduction model: originalSessions / durationDays per elapsed day
 * (e.g. 12/30 = 0.4/day). At package expiry remaining sessions become zero
 * regardless of usage. Both time-based remaining sessions AND actual
 * delivered sessions (attendance rows) are reported for transparency.
 *
 * Incentive rule: monthly PT sales < ₹1,00,000 → 20%; ≥ ₹1,00,000 → 40%.
 */
const router: IRouter = Router();

const DAY_MS = 24 * 3600 * 1000;

/** True when an insert failed on a unique index (drizzle wraps pg errors). */
export function isUniqueViolation(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const cause = (e as Error & { cause?: { code?: string } }).cause;
  if (cause?.code === "23505") return true;
  return /unique|duplicate/i.test(e.message) || /unique|duplicate/i.test(String(cause ?? ""));
}
const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const INCENTIVE_THRESHOLD_INR = 100_000;

/** Today's date label in IST, YYYY-MM-DD. */
function istToday(): string {
  return new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function isDateStr(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** Whole days from `a` to `b` (both YYYY-MM-DD); negative when b < a. */
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Last day of a package: start + duration - 1 (a 30-day pack spans 30 dates). */
function packageEndDate(startDate: string, durationDays: number): string {
  return addDays(startDate, durationDays - 1);
}

/** Parse a positive-integer route param, or send a 400 and return null. */
function parseId(req: Request, res: Response): number | null {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid id" });
    return null;
  }
  return id;
}

function incentivePct(salesInr: number): number {
  return salesInr >= INCENTIVE_THRESHOLD_INR ? 40 : 20;
}

type Membership = typeof ptMembershipsTable.$inferSelect;

export type ComputedMembership = Membership & {
  status: "active" | "expired";
  daysCompleted: number;
  remainingDays: number;
  /** Days until expiry (negative when already expired). */
  daysLeft: number;
  /** Time-based auto-deducted remaining sessions (0 after expiry). */
  sessionsAvailable: number;
  /** Actual delivered sessions (attendance count). */
  sessionsDelivered: number;
  lastSessionDate: string;
  todayAttendance: boolean;
};

function computeRow(
  m: Membership,
  attendance: { count: number; last: string; today: boolean },
  today: string,
): ComputedMembership {
  const duration = Math.max(m.durationDays, 1);
  const elapsed = Math.min(Math.max(daysBetween(m.startDate, today), 0), duration);
  const expired = today > m.endDate;
  const rate = m.originalSessions / duration;
  const sessionsAvailable = expired
    ? 0
    : Math.max(0, Math.round((m.originalSessions - rate * elapsed) * 10) / 10);
  return {
    ...m,
    status: expired ? "expired" : "active",
    daysCompleted: elapsed,
    remainingDays: Math.max(duration - elapsed, 0),
    daysLeft: daysBetween(today, m.endDate),
    sessionsAvailable,
    sessionsDelivered: attendance.count,
    lastSessionDate: attendance.last,
    todayAttendance: attendance.today,
  };
}

/** Attendance stats per membership id. */
async function attendanceStats(
  membershipIds: number[],
  today: string,
): Promise<Map<number, { count: number; last: string; today: boolean }>> {
  const map = new Map<number, { count: number; last: string; today: boolean }>();
  if (membershipIds.length === 0) return map;
  const rows = await db
    .select()
    .from(ptAttendanceTable)
    .where(inArray(ptAttendanceTable.membershipId, membershipIds));
  for (const r of rows) {
    const cur = map.get(r.membershipId) ?? { count: 0, last: "", today: false };
    cur.count += 1;
    if (r.date > cur.last) cur.last = r.date;
    if (r.date === today) cur.today = true;
    map.set(r.membershipId, cur);
  }
  return map;
}

async function computedMembershipsFor(
  staffId: number | null,
  gymId: number | null = null,
): Promise<ComputedMembership[]> {
  const today = istToday();
  const rows = staffId === null
    ? await db
        .select()
        .from(ptMembershipsTable)
        .orderBy(desc(ptMembershipsTable.createdAt))
    : gymId === null
      ? []
      : await db
        .select()
        .from(ptMembershipsTable)
        .where(
          and(
            eq(ptMembershipsTable.staffId, staffId),
            eq(ptMembershipsTable.gymId, gymId),
          ),
        )
        .orderBy(desc(ptMembershipsTable.createdAt));
  const stats = await attendanceStats(rows.map((r) => r.id), today);
  return rows.map((m) =>
    computeRow(m, stats.get(m.id) ?? { count: 0, last: "", today: false }, today),
  );
}

/** Sales (₹) for a set of memberships in a YYYY-MM month, by start date. */
function salesInMonth(rows: Membership[], month: string): number {
  return rows
    .filter((m) => m.startDate.startsWith(month) && m.paymentStatus === "paid")
    .reduce((sum, m) => sum + m.amountPaidInr, 0);
}

type TrainerMonthStats = {
  salesInr: number;
  targetInr: number;
  achievementPct: number;
  remainingTargetInr: number;
  incentivePct: number;
  grossIncentiveInr: number;
  adjustmentsInr: number;
  netIncentiveInr: number;
  approvalStatus: string;
  incentiveNote: string;
};

async function trainerMonthStats(
  staffId: number,
  month: string,
  rows: Membership[],
): Promise<TrainerMonthStats> {
  const salesInr = salesInMonth(rows, month);
  const [target] = await db
    .select()
    .from(trainerTargetsTable)
    .where(
      and(eq(trainerTargetsTable.staffId, staffId), eq(trainerTargetsTable.month, month)),
    );
  const [inc] = await db
    .select()
    .from(trainerIncentivesTable)
    .where(
      and(
        eq(trainerIncentivesTable.staffId, staffId),
        eq(trainerIncentivesTable.month, month),
      ),
    );
  const targetInr = target?.targetInr ?? 0;
  const pct = incentivePct(salesInr);
  const gross = Math.round((salesInr * pct) / 100);
  const adjustments = inc?.adjustmentsInr ?? 0;
  return {
    salesInr,
    targetInr,
    achievementPct: targetInr > 0 ? Math.round((salesInr / targetInr) * 100) : 0,
    remainingTargetInr: Math.max(targetInr - salesInr, 0),
    incentivePct: pct,
    grossIncentiveInr: gross,
    adjustmentsInr: adjustments,
    netIncentiveInr: gross + adjustments,
    approvalStatus: inc?.approvalStatus ?? "pending",
    incentiveNote: inc?.note ?? "",
  };
}

// ═══════════════════════ Trainer endpoints (staff, pt.manage) ═══════════════

router.get(
  "/staff/pt/members",
  requireStaffPermission("pt.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const me = await loadStaffOrUnauthorized(req, res);
    if (!me) return;
    if (me.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account" });
      return;
    }
    const filter = typeof req.query.filter === "string" ? req.query.filter : "";
    let rows = await computedMembershipsFor(me.id, me.gymId);
    if (filter === "active" || filter === "expired") {
      rows = rows.filter((r) => r.status === filter);
    }
    // Member profile photo (uploaded in the app) so trainers can visually
    // verify the person; UI falls back to initials when null.
    const byPhone = await avatarsByPhone(rows.map((r) => r.mobile));
    res.json({
      rows: rows.map((r) => ({
        ...r,
        avatarUrl: pickAvatar(new Map(), byPhone, null, r.mobile),
      })),
    });
  },
);

function parseMembershipBody(body: unknown): {
  ok: boolean;
  error?: string;
  values?: {
    source: string;
    memberName: string;
    membershipId: string;
    mobile: string;
    gymId: number | null;
    packageName: string;
    durationDays: number;
    originalSessions: number;
    amountPaidInr: number;
    paymentStatus: string;
    startDate: string;
    notes: string;
  };
} {
  const b = (body ?? {}) as Record<string, unknown>;
  const memberName = typeof b.memberName === "string" ? b.memberName.trim() : "";
  if (memberName.length < 2) return { ok: false, error: "Member name required" };
  const startDate = isDateStr(b.startDate) ? b.startDate : istToday();
  const durationDays = Number(b.durationDays);
  const originalSessions = Number(b.originalSessions);
  const amountPaidInr = Number(b.amountPaidInr);
  if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 730) {
    return { ok: false, error: "Duration (days) must be between 1 and 730" };
  }
  if (
    !Number.isInteger(originalSessions) ||
    originalSessions < 1 ||
    originalSessions > 1000
  ) {
    return { ok: false, error: "Sessions must be between 1 and 1000" };
  }
  if (!Number.isFinite(amountPaidInr) || amountPaidInr < 0 || amountPaidInr > 10_000_000) {
    return { ok: false, error: "Enter a valid amount" };
  }
  const gymIdNum = Number(b.gymId);
  return {
    ok: true,
    values: {
      source: b.source === "yoactiv" ? "yoactiv" : "manual",
      memberName,
      membershipId: typeof b.membershipId === "string" ? b.membershipId.trim() : "",
      mobile: typeof b.mobile === "string" ? b.mobile.trim() : "",
      gymId: Number.isInteger(gymIdNum) && gymIdNum > 0 ? gymIdNum : null,
      packageName: typeof b.packageName === "string" ? b.packageName.trim() : "",
      durationDays,
      originalSessions,
      amountPaidInr: Math.round(amountPaidInr),
      paymentStatus: b.paymentStatus === "pending" ? "pending" : "paid",
      startDate,
      notes: typeof b.notes === "string" ? b.notes.trim() : "",
    },
  };
}

router.post(
  "/staff/pt/members",
  requireStaffPermission("pt.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const me = await loadStaffOrUnauthorized(req, res);
    if (!me) return;
    const parsed = parseMembershipBody(req.body);
    if (!parsed.ok || !parsed.values) {
      res.status(400).json({ error: parsed.error ?? "Invalid input" });
      return;
    }
    const v = parsed.values;
    if (me.gymId === null || v.gymId !== me.gymId) {
      res.status(403).json({ error: "PT enrollments are limited to your assigned branch" });
      return;
    }
    let gymName = "";
    if (v.gymId) {
      const [gym] = await db
        .select({ name: gymsTable.name })
        .from(gymsTable)
        .where(eq(gymsTable.id, v.gymId));
      gymName = gym?.name ?? "";
    }
    const [row] = await db
      .insert(ptMembershipsTable)
      .values({
        ...v,
        gymName,
        staffId: me.id,
        staffName: me.name,
        endDate: packageEndDate(v.startDate, v.durationDays),
      })
      .returning();
    res.status(201).json(row);
  },
);

const PATCHABLE_RENEWAL = new Set(["pending", "renewed", "lost"]);

router.patch(
  "/staff/pt/members/:id",
  requireStaffPermission("pt.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const me = await loadStaffOrUnauthorized(req, res);
    if (!me) return;
    if (me.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account" });
      return;
    }
    const id = parseId(req, res);
    if (id === null) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const patch: Partial<Membership> = {};
    if (typeof b.renewalStatus === "string" && PATCHABLE_RENEWAL.has(b.renewalStatus)) {
      patch.renewalStatus = b.renewalStatus;
    }
    if (b.paymentStatus === "paid" || b.paymentStatus === "pending") {
      patch.paymentStatus = b.paymentStatus;
    }
    if (isDateStr(b.followUpDate) || b.followUpDate === "") {
      patch.followUpDate = b.followUpDate as string;
    }
    if (typeof b.notes === "string") patch.notes = b.notes.trim();
    const amount = Number(b.amountPaidInr);
    if (Number.isFinite(amount) && amount >= 0 && amount <= 10_000_000) {
      patch.amountPaidInr = Math.round(amount);
    }
    if (Object.keys(patch).length === 0) {
      res.status(400).json({ error: "Nothing to update" });
      return;
    }
    const [updated] = await db
      .update(ptMembershipsTable)
      .set(patch)
      .where(
        and(
          eq(ptMembershipsTable.id, id),
          eq(ptMembershipsTable.staffId, me.id),
          eq(ptMembershipsTable.gymId, me.gymId),
        ),
      )
      .returning();
    if (!updated) {
      res.status(404).json({ error: "Membership not found" });
      return;
    }
    res.json(updated);
  },
);

router.post(
  "/staff/pt/members/:id/attendance",
  requireStaffPermission("pt.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const me = await loadStaffOrUnauthorized(req, res);
    if (!me) return;
    if (me.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account" });
      return;
    }
    const id = parseId(req, res);
    if (id === null) return;
    const [m] = await db
      .select()
      .from(ptMembershipsTable)
      .where(
          and(
            eq(ptMembershipsTable.id, id),
            eq(ptMembershipsTable.staffId, me.id),
            eq(ptMembershipsTable.gymId, me.gymId!),
          ),
      );
    if (!m) {
      res.status(404).json({ error: "Membership not found" });
      return;
    }
    const today = istToday();
    if (today > m.endDate) {
      res.status(409).json({ error: "Package has expired — renew first" });
      return;
    }
    try {
      await db.insert(ptAttendanceTable).values({ membershipId: id, date: today });
    } catch (e) {
      if (isUniqueViolation(e)) {
        res.status(409).json({ error: "Already marked present today" });
        return;
      }
      throw e;
    }
    res.status(201).json({ ok: true, date: today });
  },
);

router.post(
  "/staff/pt/members/:id/renew",
  requireStaffPermission("pt.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const me = await loadStaffOrUnauthorized(req, res);
    if (!me) return;
    if (me.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account" });
      return;
    }
    const id = parseId(req, res);
    if (id === null) return;
    const [old] = await db
      .select()
      .from(ptMembershipsTable)
      .where(
        and(
          eq(ptMembershipsTable.id, id),
          eq(ptMembershipsTable.staffId, me.id),
          eq(ptMembershipsTable.gymId, me.gymId),
        ),
      );
    if (!old) {
      res.status(404).json({ error: "Membership not found" });
      return;
    }
    const parsed = parseMembershipBody({
      // Carry the member identity; the body supplies the new package terms.
      memberName: old.memberName,
      membershipId: old.membershipId,
      mobile: old.mobile,
      gymId: old.gymId,
      source: old.source,
      ...(req.body as Record<string, unknown>),
    });
    if (!parsed.ok || !parsed.values) {
      res.status(400).json({ error: parsed.error ?? "Invalid input" });
      return;
    }
    const v = parsed.values;
    // Atomic + idempotent: flipping the old row to "renewed" is the one-shot
    // guard — a concurrent/double submit finds it already renewed and aborts,
    // and the transaction rolls the insert back so no duplicate row inflates
    // sales/incentive numbers.
    const created = await db.transaction(async (tx) => {
      const [flipped] = await tx
        .update(ptMembershipsTable)
        .set({ renewalStatus: "renewed" })
        .where(
          and(
            eq(ptMembershipsTable.id, id),
            eq(ptMembershipsTable.staffId, me.id),
            eq(ptMembershipsTable.gymId, me.gymId!),
            inArray(ptMembershipsTable.renewalStatus, ["pending", "lost"]),
          ),
        )
        .returning();
      if (!flipped) return null;
      const [row] = await tx
        .insert(ptMembershipsTable)
        .values({
          ...v,
          gymName: old.gymName,
          staffId: me.id,
          staffName: me.name,
          endDate: packageEndDate(v.startDate, v.durationDays),
        })
        .returning();
      return row ?? null;
    });
    if (!created) {
      res.status(409).json({ error: "This membership was already renewed" });
      return;
    }
    res.status(201).json(created);
  },
);

// YoActiv member roster for prefilling a new PT membership. Strict branch
// scoping: an unmapped gym returns an empty list (never another branch's
// members).
router.get(
  "/staff/pt/yoactiv-members",
  requireStaffPermission("pt.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const me = await loadStaffOrUnauthorized(req, res);
    if (!me) return;
    const gymId = Number(req.query.gymId);
    if (!Number.isInteger(gymId) || gymId <= 0) {
      res.status(400).json({ error: "gymId required" });
      return;
    }
    if (me.gymId === null || gymId !== me.gymId) {
      res.status(403).json({ error: "PT member data is limited to your assigned branch" });
      return;
    }
    const [gym] = await db
      .select({ yoactivBranchId: gymsTable.yoactivBranchId, name: gymsTable.name })
      .from(gymsTable)
      .where(eq(gymsTable.id, gymId));
    if (!gym?.yoactivBranchId) {
      res.json({ members: [], mapped: false });
      return;
    }
    const members = await fetchYoactivMemberList(gym.yoactivBranchId);
    res.json({
      mapped: true,
      members: members.map((m) => ({
        memberId: m.memberId,
        name: m.name,
        mobile: m.mobile,
        status: m.status,
      })),
    });
  },
);

router.get(
  "/staff/pt/summary",
  requireStaffPermission("pt.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const me = await loadStaffOrUnauthorized(req, res);
    if (!me) return;
    if (me.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account" });
      return;
    }
    const today = istToday();
    const month =
      typeof req.query.month === "string" && /^\d{4}-\d{2}$/.test(req.query.month)
        ? req.query.month
        : today.slice(0, 7);
    const [gym] = await db
      .select({ name: gymsTable.name })
      .from(gymsTable)
      .where(eq(gymsTable.id, me.gymId));
    if (!gym) {
      res.status(403).json({ error: "The assigned branch is unavailable" });
      return;
    }
    const rows = await computedMembershipsFor(me.id, me.gymId);
    const active = rows.filter((r) => r.status === "active");
    const expired = rows.filter((r) => r.status === "expired");
    const year = month.slice(0, 4);
    const stats = await trainerMonthStats(me.id, month, rows);

    const expiringWithin = (days: number) =>
      active.filter((r) => r.daysLeft >= 0 && r.daysLeft <= days && r.renewalStatus === "pending");
    const pendingPaymentsInr = rows
      .filter((r) => r.paymentStatus === "pending")
      .reduce((s, r) => s + r.amountPaidInr, 0);
    const lostRevenueInr = expired
      .filter((r) => r.renewalStatus !== "renewed")
      .reduce((s, r) => s + r.amountPaidInr, 0);

    const alerts: { kind: string; message: string }[] = [];
    for (const r of expiringWithin(0)) {
      alerts.push({ kind: "expiry", message: `${r.memberName}'s PT expires TODAY` });
    }
    for (const r of active.filter((x) => x.daysLeft === 1 && x.renewalStatus === "pending")) {
      alerts.push({ kind: "expiry", message: `${r.memberName}'s PT expires tomorrow` });
    }
    for (const r of active.filter((x) => x.daysLeft > 1 && x.daysLeft <= 3 && x.renewalStatus === "pending")) {
      alerts.push({ kind: "expiry", message: `${r.memberName}'s PT expires in ${r.daysLeft} days` });
    }
    for (const r of active.filter((x) => x.daysLeft > 3 && x.daysLeft <= 7 && x.renewalStatus === "pending")) {
      alerts.push({ kind: "expiry", message: `${r.memberName}'s PT expires in ${r.daysLeft} days` });
    }
    if (pendingPaymentsInr > 0) {
      alerts.push({ kind: "payment", message: `₹${pendingPaymentsInr.toLocaleString("en-IN")} in pending payments` });
    }
    if (stats.targetInr > 0 && stats.achievementPct < 50) {
      alerts.push({ kind: "target", message: `Target achievement below 50% (${stats.achievementPct}%)` });
    }
    if (stats.salesInr >= INCENTIVE_THRESHOLD_INR) {
      alerts.push({ kind: "incentive", message: "₹1 lakh crossed — 40% incentive unlocked! 🎉" });
    }

    res.json({
      branchName: gym.name,
      month,
      summary: {
        activeMembers: active.length,
        expiredMembers: expired.length,
        revenueTodayInr: rows
          .filter((r) => r.startDate === today && r.paymentStatus === "paid")
          .reduce((s, r) => s + r.amountPaidInr, 0),
        revenueMonthInr: stats.salesInr,
        revenueYearInr: rows
          .filter((r) => r.startDate.startsWith(year) && r.paymentStatus === "paid")
          .reduce((s, r) => s + r.amountPaidInr, 0),
        pendingPaymentsInr,
        lostRevenueInr,
        todaysSessions: rows.filter((r) => r.todayAttendance).length,
        pendingRenewals: expiringWithin(7).length,
        sevenDayExpiry: expiringWithin(7).map((r) => ({
          id: r.id,
          memberName: r.memberName,
          mobile: r.mobile,
          endDate: r.endDate,
          daysLeft: r.daysLeft,
          amountPaidInr: r.amountPaidInr,
        })),
      },
      target: stats,
      alerts,
    });
  },
);

// One-call data for the mobile PT trainer home (staff category pt_trainer).
// Every figure is the signed-in trainer's own, scoped to their branch.
router.get(
  "/staff/pt/home",
  requireStaffPermission("pt.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const me = await loadStaffOrUnauthorized(req, res);
    if (!me) return;
    if (me.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account" });
      return;
    }
    const gymId = me.gymId;
    const today = istToday();
    const month = today.slice(0, 7);
    const [y, m] = month.split("-").map(Number);
    const lastMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
    await Promise.all([ensureTeamTasksSchema(), ensureMemberServicesSchema()]);
    const rows = await computedMembershipsFor(me.id, gymId);
    const [stats, lastStats, staffRow, leaderboard, rating, tasks, recent] = await Promise.all([
      trainerMonthStats(me.id, month, rows),
      trainerMonthStats(me.id, lastMonth, rows),
      db.select({ yoactivStaffId: staffTable.yoactivStaffId }).from(staffTable).where(eq(staffTable.id, me.id)),
      pool.query<{ staffId: number; salesInr: number }>(
        `SELECT s.id AS "staffId",
                COALESCE((SELECT SUM(p.amount_paid_inr) FROM pt_memberships p
                  WHERE p.staff_id = s.id AND p.gym_id = $1 AND p.payment_status = 'paid' AND p.start_date LIKE $2 || '%'), 0)::float8 AS "salesInr"
           FROM staff s
          WHERE s.gym_id = $1 AND s.is_active AND s.archived_at IS NULL
            AND (s.staff_category = 'pt_trainer' OR s.id = $3)`,
        [gymId, month, me.id],
      ),
      pool.query<{ avg: number | null; total: number; monthAvg: number | null; priorAvg: number | null }>(
        `SELECT ROUND(AVG(r.rating)::numeric, 1)::float8 AS avg, count(*)::int AS total,
                ROUND((AVG(r.rating) FILTER (WHERE to_char(r.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = $3))::numeric, 1)::float8 AS "monthAvg",
                ROUND((AVG(r.rating) FILTER (WHERE to_char(r.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') < $3))::numeric, 1)::float8 AS "priorAvg"
           FROM branch_reviews r
           JOIN staff s ON s.id = $1 AND s.yoactiv_staff_id IS NOT NULL AND s.yoactiv_staff_id <> '' AND r.trainer_id = s.yoactiv_staff_id
          WHERE r.gym_id = $2 AND NOT r.is_sample AND r.is_published
            AND COALESCE(r.moderation_status, 'approved') <> 'rejected'`,
        [me.id, gymId, month],
      ),
      pool.query<{ appointments: number; teamTasks: number }>(
        `SELECT (SELECT count(*)::int FROM member_service_assignments WHERE staff_id = $1 AND status IN ('pending','confirmed')) AS appointments,
                (SELECT count(*)::int FROM staff_team_tasks WHERE assignee_staff_id = $1 AND status IN ('assigned','in_progress','rework')) AS "teamTasks"`,
        [me.id],
      ),
      pool.query<{ kind: string; title: string; at: string }>(
        `(SELECT 'session' AS kind, p.member_name AS title, a.created_at AS at
            FROM pt_attendance a JOIN pt_memberships p ON p.id = a.membership_id
           WHERE p.staff_id = $1 AND p.gym_id = $2 ORDER BY a.created_at DESC LIMIT 5)
         UNION ALL
         (SELECT 'package', p.member_name || COALESCE(' · ' || NULLIF(p.package_name, ''), ''), p.created_at
            FROM pt_memberships p WHERE p.staff_id = $1 AND p.gym_id = $2 ORDER BY p.created_at DESC LIMIT 5)
         UNION ALL
         (SELECT 'assessment', a.member_name, a.created_at
            FROM member_physical_assessments a WHERE a.staff_id = $1 ORDER BY a.created_at DESC LIMIT 5)
         ORDER BY at DESC LIMIT 5`,
        [me.id, gymId],
      ),
    ]);

    const active = rows.filter((r) => r.status === "active");
    const paidIn = (mon: string) => rows.filter((r) => r.paymentStatus === "paid" && r.startDate.startsWith(mon));
    const packagesMonth = paidIn(month).length;
    const packagesLast = paidIn(lastMonth).length;
    const changePct = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);

    const board = leaderboard.rows
      .map((r) => ({ staffId: Number(r.staffId), salesInr: Number(r.salesInr) }))
      .sort((a, b) => b.salesInr - a.salesInr);
    const mine = board.find((r) => r.staffId === me.id);
    const rank = mine && mine.salesInr > 0 ? board.filter((r) => r.salesInr > mine.salesInr).length + 1 : null;
    const standing = rank === null ? "Not ranked yet" : rank === 1 ? "Leader" : rank <= 3 ? "Contender" : `#${rank} of ${board.length}`;

    const r = rating.rows[0];
    res.json({
      today,
      month,
      linkedForReviews: Boolean(staffRow[0]?.yoactivStaffId),
      target: {
        targetInr: stats.targetInr > 0 ? stats.targetInr : null,
        achievedInr: stats.salesInr,
        pct: stats.targetInr > 0 ? stats.achievementPct : null,
        remainingInr: stats.targetInr > 0 ? stats.remainingTargetInr : null,
      },
      clients: {
        active: active.length,
        newThisMonth: rows.filter((x) => x.startDate.startsWith(month)).length,
      },
      sessionsToday: {
        done: active.filter((x) => x.todayAttendance).length,
        planned: active.length,
      },
      packages: { month: packagesMonth, lastMonth: packagesLast, changePct: changePct(packagesMonth, packagesLast) },
      incentive: {
        netInr: stats.netIncentiveInr,
        pct: stats.incentivePct,
        approvalStatus: stats.approvalStatus,
        changePct: changePct(stats.netIncentiveInr, lastStats.netIncentiveInr),
      },
      ptOfMonth: { rank, of: board.length, standing },
      rating: {
        avg: r?.avg ?? null,
        total: r?.total ?? 0,
        change: r?.monthAvg != null && r?.priorAvg != null ? Math.round((r.monthAvg - r.priorAvg) * 10) / 10 : null,
      },
      openTasks: (tasks.rows[0]?.appointments ?? 0) + (tasks.rows[0]?.teamTasks ?? 0),
      renewalsDue: active.filter((x) => x.daysLeft >= 0 && x.daysLeft <= 7 && x.renewalStatus === "pending").length,
      recent: recent.rows,
    });
  },
);

// Member reviews that name this trainer (linked by their YoActiv staff id).
router.get(
  "/staff/pt/feedback",
  requireStaffPermission("pt.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const me = await loadStaffOrUnauthorized(req, res);
    if (!me) return;
    if (me.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account" });
      return;
    }
    const { rows } = await pool.query(
      `SELECT r.id, r.reviewer_name AS "reviewerName", r.rating::float8 AS rating, r.review_text AS text, r.created_at AS "createdAt"
         FROM branch_reviews r
         JOIN staff s ON s.id = $1 AND s.yoactiv_staff_id IS NOT NULL AND s.yoactiv_staff_id <> '' AND r.trainer_id = s.yoactiv_staff_id
        WHERE r.gym_id = $2 AND NOT r.is_sample AND r.is_published
          AND COALESCE(r.moderation_status, 'approved') <> 'rejected'
        ORDER BY r.created_at DESC LIMIT 200`,
      [me.id, me.gymId],
    );
    const total = rows.length;
    const avg = total ? Math.round((rows.reduce((t, x) => t + Number(x.rating), 0) / total) * 10) / 10 : null;
    const dist = [5, 4, 3, 2, 1].map((star) => ({ star, count: rows.filter((x) => Math.round(Number(x.rating)) === star).length }));
    res.json({ summary: { total, avg, dist }, rows });
  },
);

// ═══════════════════════ Admin (manager) endpoints ══════════════════════════

async function ptTrainers(): Promise<{ id: number; name: string }[]> {
  const staff = await db
    .select({ id: staffTable.id, name: staffTable.name, permissions: staffTable.permissions, isActive: staffTable.isActive })
    .from(staffTable);
  return staff
    .filter((s) => s.isActive && (s.permissions ?? []).includes("pt.manage"))
    .map((s) => ({ id: s.id, name: s.name }));
}

router.get(
  "/admin/pt/overview",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const today = istToday();
    const month =
      typeof req.query.month === "string" && /^\d{4}-\d{2}$/.test(req.query.month)
        ? req.query.month
        : today.slice(0, 7);
    const trainers = await ptTrainers();
    const all = await computedMembershipsFor(null);
    const byTrainer = new Map<number, ComputedMembership[]>();
    for (const r of all) {
      const list = byTrainer.get(r.staffId) ?? [];
      list.push(r);
      byTrainer.set(r.staffId, list);
    }

    const rows = await Promise.all(
      trainers.map(async (t) => {
        const mine = byTrainer.get(t.id) ?? [];
        const stats = await trainerMonthStats(t.id, month, mine);
        return {
          staffId: t.id,
          staffName: t.name,
          activeMembers: mine.filter((r) => r.status === "active").length,
          expiredMembers: mine.filter((r) => r.status === "expired").length,
          renewalsPending: mine.filter(
            (r) => r.status === "active" && r.daysLeft <= 7 && r.daysLeft >= 0 && r.renewalStatus === "pending",
          ).length,
          ...stats,
        };
      }),
    );

    const branchRevenue = new Map<string, number>();
    for (const r of all) {
      if (r.startDate.startsWith(month) && r.paymentStatus === "paid") {
        const key = r.gymName || "Unassigned";
        branchRevenue.set(key, (branchRevenue.get(key) ?? 0) + r.amountPaidInr);
      }
    }
    const sorted = [...rows].sort((a, b) => b.salesInr - a.salesInr);
    res.json({
      month,
      trainers: rows,
      branchRevenue: [...branchRevenue.entries()].map(([gymName, revenueInr]) => ({
        gymName,
        revenueInr,
      })),
      bestPerformer: sorted[0]?.staffName ?? "",
      lowestPerformer: sorted.length > 1 ? sorted[sorted.length - 1]!.staffName : "",
      totalIncentivePayableInr: rows.reduce((s, r) => s + r.netIncentiveInr, 0),
      totalRevenueInr: rows.reduce((s, r) => s + r.salesInr, 0),
    });
  },
);

router.get(
  "/admin/pt/targets",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const month =
      typeof req.query.month === "string" && /^\d{4}-\d{2}$/.test(req.query.month)
        ? req.query.month
        : istToday().slice(0, 7);
    const trainers = await ptTrainers();
    const targets = await db
      .select()
      .from(trainerTargetsTable)
      .where(eq(trainerTargetsTable.month, month));
    const byStaff = new Map(targets.map((t) => [t.staffId, t.targetInr]));
    res.json({
      month,
      targets: trainers.map((t) => ({
        staffId: t.id,
        staffName: t.name,
        targetInr: byStaff.get(t.id) ?? 0,
      })),
    });
  },
);

router.put(
  "/admin/pt/targets",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const staffId = Number(b.staffId);
    const month = typeof b.month === "string" && /^\d{4}-\d{2}$/.test(b.month) ? b.month : "";
    const targetInr = Number(b.targetInr);
    if (!Number.isInteger(staffId) || !month || !Number.isFinite(targetInr) || targetInr < 0) {
      res.status(400).json({ error: "staffId, month (YYYY-MM) and targetInr required" });
      return;
    }
    await db
      .insert(trainerTargetsTable)
      .values({ staffId, month, targetInr: Math.round(targetInr) })
      .onConflictDoUpdate({
        target: [trainerTargetsTable.staffId, trainerTargetsTable.month],
        set: { targetInr: Math.round(targetInr) },
      });
    res.json({ ok: true });
  },
);

router.put(
  "/admin/pt/incentives",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const staffId = Number(b.staffId);
    const month = typeof b.month === "string" && /^\d{4}-\d{2}$/.test(b.month) ? b.month : "";
    const adjustmentsInr = Number(b.adjustmentsInr ?? 0);
    const approvalStatus = b.approvalStatus === "approved" ? "approved" : "pending";
    const note = typeof b.note === "string" ? b.note.trim() : "";
    if (!Number.isInteger(staffId) || !month || !Number.isFinite(adjustmentsInr)) {
      res.status(400).json({ error: "staffId, month and adjustmentsInr required" });
      return;
    }
    await db
      .insert(trainerIncentivesTable)
      .values({ staffId, month, adjustmentsInr: Math.round(adjustmentsInr), approvalStatus, note })
      .onConflictDoUpdate({
        target: [trainerIncentivesTable.staffId, trainerIncentivesTable.month],
        set: { adjustmentsInr: Math.round(adjustmentsInr), approvalStatus, note },
      });
    res.json({ ok: true });
  },
);

// Admin-managed sales targets and incentive rates for monthly branch reporting.
router.get(
  "/admin/branch-sales-targets",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const month = validSalesMonth(req.query.month) ?? istToday().slice(0, 7);
    const [branches, configs] = await Promise.all([
      db
        .select({
          id: gymsTable.id,
          name: gymsTable.name,
          ownerPartnerId: gymsTable.ownerPartnerId,
        })
        .from(gymsTable)
        .orderBy(gymsTable.name),
      db
        .select()
        .from(branchSalesTargetsTable)
        .where(eq(branchSalesTargetsTable.month, month)),
    ]);
    const byGym = new Map(configs.map((row) => [row.gymId, row]));
    res.json({
      month,
      branches: branches.map((branch) => {
        const config = byGym.get(branch.id);
        return {
          gymId: branch.id,
          gymName: branch.name,
          ownerPartnerId: branch.ownerPartnerId,
          targetInr: config?.targetInr ?? null,
          incentiveRatePct: config?.incentiveRatePct ?? null,
        };
      }),
    });
  },
);

router.put(
  "/admin/branch-sales-targets",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const gymId = Number(body.gymId);
    const month = validSalesMonth(body.month);
    const targetInr = Number(body.targetInr);
    const rawRate = body.incentiveRatePct;
    const incentiveRatePct =
      rawRate === undefined || rawRate === null || rawRate === "" ? 0 : Number(rawRate);
    if (
      !Number.isInteger(gymId) ||
      gymId <= 0 ||
      !month ||
      !Number.isSafeInteger(targetInr) ||
      targetInr <= 0 ||
      !Number.isInteger(incentiveRatePct) ||
      incentiveRatePct < 0 ||
      incentiveRatePct > 100
    ) {
      res.status(400).json({
        error: "A valid gym, month, and positive target amount are required",
      });
      return;
    }
    const [branch] = await db
      .select({ id: gymsTable.id })
      .from(gymsTable)
      .where(eq(gymsTable.id, gymId));
    if (!branch) {
      res.status(404).json({ error: "Branch not found" });
      return;
    }
    await db
      .insert(branchSalesTargetsTable)
      .values({ gymId, month, targetInr, incentiveRatePct })
      .onConflictDoUpdate({
        target: [branchSalesTargetsTable.gymId, branchSalesTargetsTable.month],
        set: { targetInr, incentiveRatePct, updatedAt: new Date() },
      });
    res.json({ ok: true });
  },
);

router.get(
  "/admin/staff-sales-settings",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const month = validSalesMonth(req.query.month) ?? istToday().slice(0, 7);
    const start = new Date(`${month}-01T00:00:00+05:30`);
    const [year, monthNumber] = month.split("-").map(Number);
    const nextMonth =
      monthNumber === 12
        ? `${year + 1}-01`
        : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
    const end = new Date(`${nextMonth}-01T00:00:00+05:30`);
    const [staff, targets, membershipSales, trainerSales] = await Promise.all([
      db
        .select({
          id: staffTable.id,
          name: staffTable.name,
          email: staffTable.email,
          username: staffTable.username,
          gymId: staffTable.gymId,
          gymName: gymsTable.name,
          staffCategory: staffTable.staffCategory,
          isActive: staffTable.isActive,
          archivedAt: staffTable.archivedAt,
          employeeCode: staffTable.employeeCode,
          incentiveRatePct: staffTable.incentiveRatePct,
        })
        .from(staffTable)
        .leftJoin(gymsTable, eq(staffTable.gymId, gymsTable.id))
        .orderBy(asc(gymsTable.name), asc(staffTable.name), asc(staffTable.id)),
      db
        .select()
        .from(staffSalesTargetsTable)
        .where(eq(staffSalesTargetsTable.month, month)),
      db
        .select({
          staffId: sql<number>`COALESCE(${packageBookingsTable.incentiveStaffId}, ${packageBookingsTable.enrolledByStaffId})`,
          amountInr: packageBookingsTable.amountInr,
        })
        .from(packageBookingsTable)
        .where(
          and(
            eq(packageBookingsTable.status, "paid"),
            gte(packageBookingsTable.paidAt, start),
            lt(packageBookingsTable.paidAt, end),
            sql`COALESCE(${packageBookingsTable.incentiveStaffId}, ${packageBookingsTable.enrolledByStaffId}) IS NOT NULL`,
          ),
        ),
      db
        .select({
          staffId: staffTable.id,
          amountInr: trainerBookingsTable.amountInr,
        })
        .from(trainerBookingsTable)
        .innerJoin(
          staffTable,
          and(
            eq(staffTable.yoactivStaffId, trainerBookingsTable.trainerId),
            eq(staffTable.gymId, trainerBookingsTable.gymId),
          ),
        )
        .where(
          and(
            eq(trainerBookingsTable.status, "paid"),
            gte(trainerBookingsTable.paidAt, start),
            lt(trainerBookingsTable.paidAt, end),
          ),
        ),
    ]);
    await ensureEmployeeDiscountsTable();
    const discountRows = await pool.query<{
      code: string;
      discountType: "percent" | "amount";
      discountValue: number;
      isActive: boolean;
    }>(
      `SELECT UPPER(code) AS code, discount_type AS "discountType",
              discount_value::float8 AS "discountValue", is_active AS "isActive"
         FROM employee_discounts`,
    );
    const discountsByCode = new Map(
      discountRows.rows
        .filter((d) => d.isActive)
        .map((d) => [d.code, { discountType: d.discountType, discountValue: d.discountValue }]),
    );
    const salesByStaff = new Map<number, number>();
    const targetsByStaff = new Map(targets.map((row) => [row.staffId, row.targetInr]));
    for (const sale of [...membershipSales, ...trainerSales]) {
      salesByStaff.set(
        sale.staffId,
        (salesByStaff.get(sale.staffId) ?? 0) + sale.amountInr,
      );
    }
    res.json(
      ListAdminStaffSalesSettingsResponse.parse({
        month,
        staff: staff.map((row) => {
          const paidSalesInr = salesByStaff.get(row.id) ?? 0;
          const codeKey = (row.employeeCode || "").trim().toUpperCase();
          const disc = codeKey ? discountsByCode.get(codeKey) : undefined;
          return {
            ...row,
            archivedAt: row.archivedAt?.toISOString() ?? null,
            suggestedEmployeeCode: staffEmployeeCode(row.id),
            discountType: disc?.discountType ?? null,
            discountValue: disc?.discountValue ?? null,
            targetInr: targetsByStaff.get(row.id) ?? null,
            paidSalesInr,
            estimatedIncentiveInr:
              row.incentiveRatePct === null
                ? null
                : Math.round((paidSalesInr * row.incentiveRatePct) / 100),
          };
        }),
      }),
    );
  },
);

router.put(
  "/admin/staff-sales-settings/:staffId",
  requireAdmin,
  async (req: Request, res: Response): Promise<void> => {
    const staffId = Number(req.params.staffId);
    const parsed = UpdateAdminStaffSalesSettingsBody.safeParse(req.body);
    const employeeCode = parsed.success
      ? normalizeStaffEmployeeCode(parsed.data.employeeCode)
      : null;
    const month = parsed.success ? validSalesMonth(parsed.data.month) : null;
    const targetInr = parsed.success ? parsed.data.targetInr : null;
    const discountType = parsed.success ? (parsed.data.discountType ?? null) : null;
    const discountValue = parsed.success ? (parsed.data.discountValue ?? null) : null;
    if (
      !Number.isSafeInteger(staffId) ||
      staffId <= 0 ||
      !parsed.success ||
      !employeeCode ||
      !month ||
      (targetInr !== null &&
        (!Number.isSafeInteger(targetInr) || targetInr <= 0)) ||
      (discountValue !== null &&
        (!Number.isFinite(discountValue) ||
          discountValue < 0 ||
          (discountType === "percent" && discountValue > 100)))
    ) {
      res.status(400).json({
        error: "Enter a valid employee code, discount value, month, and positive whole-rupee target.",
      });
      return;
    }
    try {
      await ensureEmployeeDiscountsTable();
      const [updated] = await db.transaction(async (tx) => {
        const [existingStaff] = await tx
          .select({
            id: staffTable.id,
            name: staffTable.name,
            whatsappMobile: staffTable.whatsappMobile,
            oldEmployeeCode: staffTable.employeeCode,
          })
          .from(staffTable)
          .where(eq(staffTable.id, staffId))
          .limit(1);
        if (!existingStaff) return [];
        const [staffUpdate] = await tx
          .update(staffTable)
          .set({
            employeeCode,
            ...(parsed.data.incentiveRatePct !== undefined
              ? { incentiveRatePct: parsed.data.incentiveRatePct }
              : {}),
          })
          .where(eq(staffTable.id, staffId))
          .returning({ id: staffTable.id });
        if (!staffUpdate) return [];
        if (targetInr === null) {
          await tx
            .delete(staffSalesTargetsTable)
            .where(
              and(
                eq(staffSalesTargetsTable.staffId, staffId),
                eq(staffSalesTargetsTable.month, month),
              ),
            );
        } else {
          await tx
            .insert(staffSalesTargetsTable)
            .values({ staffId, month, targetInr })
            .onConflictDoUpdate({
              target: [staffSalesTargetsTable.staffId, staffSalesTargetsTable.month],
              set: { targetInr, updatedAt: new Date() },
            });
        }
        return [{ ...staffUpdate, existingStaff }];
      });
      if (!updated) {
        res.status(404).json({ error: "Staff member not found." });
        return;
      }
      if (parsed.data.discountType !== undefined || parsed.data.discountValue !== undefined) {
        const oldCode = (updated.existingStaff.oldEmployeeCode ?? "").trim().toUpperCase();
        const newCode = employeeCode.trim().toUpperCase();
        const mobile = (updated.existingStaff.whatsappMobile ?? "").replace(/\D/g, "");
        if (discountType && discountValue !== null && discountValue > 0) {
          if (oldCode && oldCode !== newCode) {
            await pool.query(
              `UPDATE employee_discounts SET is_active = false WHERE UPPER(code) = $1`,
              [oldCode],
            );
          }
          const existingDiscount = await pool.query<{ id: number }>(
            `SELECT id FROM employee_discounts WHERE UPPER(code) = $1 LIMIT 1`,
            [newCode],
          );
          if (existingDiscount.rows[0]) {
            await pool.query(
              `UPDATE employee_discounts
                  SET employee_name = $2, mobile = $3, code = $4,
                      discount_type = $5, discount_value = $6, is_active = true
                WHERE id = $1`,
              [existingDiscount.rows[0].id, updated.existingStaff.name, mobile, newCode, discountType, discountValue],
            );
          } else {
            await pool.query(
              `INSERT INTO employee_discounts (employee_name, mobile, code, discount_type, discount_value, is_active)
               VALUES ($1, $2, $3, $4, $5, true)`,
              [updated.existingStaff.name, mobile, newCode, discountType, discountValue],
            );
          }
        } else {
          await pool.query(
            `UPDATE employee_discounts SET is_active = false WHERE UPPER(code) = $1`,
            [newCode],
          );
        }
      }
      res.json(UpdateAdminStaffSalesSettingsResponse.parse({ ok: true }));
    } catch (error) {
      const code = (error as { code?: string; cause?: { code?: string } })?.code ??
        (error as { cause?: { code?: string } })?.cause?.code;
      if (code === "23505") {
        res.status(409).json({ error: "That employee code is already assigned." });
        return;
      }
      throw error;
    }
  },
);

// Aggregate recorded paid purchases only after scoping to the partner's
// currently owned branches. Team accounts also require their bookings grant.
router.get(
  "/partner/dashboard/sales-target",
  requirePartner,
  requirePartnerPerm("bookings"),
  async (req: Request, res: Response): Promise<void> => {
    const month = validSalesMonth(req.query.month) ?? istToday().slice(0, 7);
    const branches = await db
      .select({ id: gymsTable.id, name: gymsTable.name })
      .from(gymsTable)
      .where(eq(gymsTable.ownerPartnerId, req.session.partnerId!))
      .orderBy(gymsTable.name);
    if (branches.length === 0) {
      res.json({ month, branches: [] });
      return;
    }
    const gymIds = branches.map((branch) => branch.id);
    const start = new Date(`${month}-01T00:00:00+05:30`);
    const [year, monthNumber] = month.split("-").map(Number);
    const nextMonth =
      monthNumber === 12
        ? `${year + 1}-01`
        : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
    const end = new Date(`${nextMonth}-01T00:00:00+05:30`);
    await ensureMemberBillsTable();
    const [configs, membershipSales, trainerSales, deskBillSales, importedMembershipSales, importedPtSales] = await Promise.all([
      db
        .select()
        .from(branchSalesTargetsTable)
        .where(
          and(
            eq(branchSalesTargetsTable.month, month),
            inArray(branchSalesTargetsTable.gymId, gymIds),
          ),
        ),
      db
        .select({
          gymId: packageBookingsTable.gymId,
          amountInr: packageBookingsTable.amountInr,
        })
        .from(packageBookingsTable)
        .where(
          and(
            inArray(packageBookingsTable.gymId, gymIds),
            eq(packageBookingsTable.status, "paid"),
            gte(packageBookingsTable.paidAt, start),
            lt(packageBookingsTable.paidAt, end),
          ),
        ),
      db
        .select({
          gymId: trainerBookingsTable.gymId,
          amountInr: trainerBookingsTable.amountInr,
        })
        .from(trainerBookingsTable)
        .where(
          and(
            inArray(trainerBookingsTable.gymId, gymIds),
            eq(trainerBookingsTable.status, "paid"),
            gte(trainerBookingsTable.paidAt, start),
            lt(trainerBookingsTable.paidAt, end),
          ),
        ),
      pool.query<{ gymId: number; amountInr: number }>(
        `SELECT gym_id AS "gymId", ROUND(COALESCE(SUM(paid_inr), 0))::int AS "amountInr"
           FROM member_bills
          WHERE gym_id = ANY($1::int[])
            AND paid_inr > 0
            AND created_at >= $2::timestamptz
            AND created_at < $3::timestamptz
          GROUP BY gym_id`,
        [gymIds, start, end],
      ).then((r) => r.rows),
      listImportedMembershipSalesForGyms(gymIds),
      listImportedPtSalesForGyms(gymIds),
    ]);
    const salesByGym = new Map<number, number>();
    for (const sale of [
      ...membershipSales,
      ...trainerSales,
      ...deskBillSales,
      ...importedMembershipSales.filter((s) => s.saleDate.startsWith(month)),
      ...importedPtSales.filter((s) => s.saleDate.startsWith(month)),
    ]) {
      salesByGym.set(
        sale.gymId,
        (salesByGym.get(sale.gymId) ?? 0) + sale.amountInr,
      );
    }
    const configByGym = new Map(configs.map((config) => [config.gymId, config]));
    res.json({
      month,
      branches: branches.map((branch) => {
        const config = configByGym.get(branch.id);
        const salesInr = salesByGym.get(branch.id) ?? 0;
        const metrics = branchSalesTargetMetrics({
          salesInr,
          targetInr: config?.targetInr ?? null,
          incentiveRatePct: config?.incentiveRatePct ?? null,
        });
        return {
          gymId: branch.id,
          gymName: branch.name,
          salesInr,
          targetInr: config?.targetInr ?? null,
          achievementPct: metrics.achievementPct,
          remainingTargetInr: metrics.remainingTargetInr,
          incentiveRatePct: config?.incentiveRatePct ?? null,
          incentiveEarningsInr: metrics.incentiveEarningsInr,
        };
      }),
      structure: await getIncentiveStructure(),
    });
  },
);

// Owner-only month-to-date sales performance for active staff assigned to the
// owner's branches. Sales use the same attribution rules as each staff member's
// Sales Target page: paid online memberships plus paid desk bills they recorded.
router.get(
  "/partner/dashboard/team-performance",
  requirePartner,
  requirePartnerOwner,
  async (req: Request, res: Response): Promise<void> => {
    const month = istToday().slice(0, 7);
    const start = new Date(`${month}-01T00:00:00+05:30`);
    const [year, monthNumber] = month.split("-").map(Number);
    const nextMonth = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
    const end = new Date(`${nextMonth}-01T00:00:00+05:30`);
    const staff = await db
      .select({
        id: staffTable.id,
        name: staffTable.name,
        gymId: gymsTable.id,
        gymName: gymsTable.name,
      })
      .from(staffTable)
      .innerJoin(
        gymsTable,
        and(
          eq(staffTable.gymId, gymsTable.id),
          eq(gymsTable.ownerPartnerId, req.session.partnerId!),
        ),
      )
      .where(and(eq(staffTable.isActive, true), isNull(staffTable.archivedAt)))
      .orderBy(asc(gymsTable.name), asc(staffTable.name), asc(staffTable.id));
    if (staff.length === 0) {
      res.json({ month, staff: [] });
      return;
    }
    const staffIds = staff.map((row) => row.id);
    const gymIds = [...new Set(staff.map((row) => row.gymId))];
    const gymByStaff = new Map(staff.map((row) => [row.id, row.gymId]));
    await ensureMemberBillsTable();
    const [targets, onlineSales, deskBills] = await Promise.all([
      db
        .select({ staffId: staffSalesTargetsTable.staffId, targetInr: staffSalesTargetsTable.targetInr })
        .from(staffSalesTargetsTable)
        .where(and(
          eq(staffSalesTargetsTable.month, month),
          inArray(staffSalesTargetsTable.staffId, staffIds),
        )),
      db
        .select({
          staffId: sql<number>`COALESCE(${packageBookingsTable.incentiveStaffId}, ${packageBookingsTable.enrolledByStaffId})`,
          gymId: packageBookingsTable.gymId,
          amountInr: packageBookingsTable.amountInr,
        })
        .from(packageBookingsTable)
        .where(and(
          inArray(packageBookingsTable.gymId, gymIds),
          eq(packageBookingsTable.status, "paid"),
          gte(packageBookingsTable.paidAt, start),
          lt(packageBookingsTable.paidAt, end),
          inArray(sql`COALESCE(${packageBookingsTable.incentiveStaffId}, ${packageBookingsTable.enrolledByStaffId})`, staffIds),
        )),
      pool.query<{ staffId: number; gymId: number; amountInr: number }>(
        `SELECT created_by_staff_id AS "staffId", gym_id AS "gymId",
                ROUND(COALESCE(SUM(paid_inr), 0))::int AS "amountInr"
           FROM member_bills
          WHERE gym_id = ANY($1::int[])
            AND created_by_staff_id = ANY($2::int[])
            AND paid_inr > 0
            AND created_at >= $3::timestamptz
            AND created_at < $4::timestamptz
          GROUP BY created_by_staff_id, gym_id`,
        [gymIds, staffIds, start, end],
      ).then((result) => result.rows),
    ]);
    const targetsByStaff = new Map(targets.map((row) => [row.staffId, row.targetInr]));
    const salesByStaff = new Map<number, number>();
    for (const row of [...onlineSales, ...deskBills]) {
      if (gymByStaff.get(row.staffId) !== row.gymId) continue;
      salesByStaff.set(row.staffId, (salesByStaff.get(row.staffId) ?? 0) + row.amountInr);
    }
    res.json({
      month,
      staff: staff.map((row) => {
        const targetInr = targetsByStaff.get(row.id) ?? null;
        const salesInr = salesByStaff.get(row.id) ?? 0;
        return {
          ...row,
          targetInr,
          salesInr,
          achievementPct: targetInr !== null && targetInr > 0
            ? Math.round((salesInr / targetInr) * 100)
            : null,
        };
      }),
    });
  },
);

/** Sales 360 "Team Targets & Achievement" roles; each groups one or more staff categories. */
const TEAM_TARGET_ROLES: { key: string; label: string; categories: string[] }[] = [
  { key: "club_manager", label: "Club Manager", categories: ["club_manager", "assistant_club_manager"] },
  { key: "sales_manager", label: "Sales Manager", categories: ["sales_experts"] },
  { key: "fitness_experts", label: "Fitness Experts", categories: ["self_experts", "general_trainer"] },
  { key: "personal_trainer", label: "Personal Trainer", categories: ["pt_trainer"] },
  { key: "fitness_manager", label: "Fitness Manager", categories: ["fitness_manager"] },
];

// Live month-to-date targets vs achieved, grouped by role, for the staff
// member's own branch. Achieved uses the same attribution as Active Team
// Performance: paid online memberships credited to the staff member plus paid
// desk bills they recorded.
router.get(
  "/staff/dashboard/sales/team-targets",
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (!hasStaffPermission(staff.permissions, "sales.dashboard") || !hasStaffPermission(staff.permissions, "sales.target")) {
      res.status(403).json({ error: "Permission denied", required: "sales.target" });
      return;
    }
    if (staff.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account" });
      return;
    }
    const gymId = staff.gymId;
    const month = istToday().slice(0, 7);
    const start = new Date(`${month}-01T00:00:00+05:30`);
    const [year, monthNumber] = month.split("-").map(Number);
    const nextMonth = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
    const end = new Date(`${nextMonth}-01T00:00:00+05:30`);
    const allCategories = TEAM_TARGET_ROLES.flatMap((role) => role.categories);
    const members = await db
      .select({ id: staffTable.id, staffCategory: staffTable.staffCategory })
      .from(staffTable)
      .where(and(
        eq(staffTable.gymId, gymId),
        eq(staffTable.isActive, true),
        isNull(staffTable.archivedAt),
        inArray(staffTable.staffCategory, allCategories),
      ));
    const staffIds = members.map((row) => row.id);
    await ensureMemberBillsTable();
    const [targets, onlineSales, deskBills] = staffIds.length === 0 ? [[], [], []] : await Promise.all([
      db
        .select({ staffId: staffSalesTargetsTable.staffId, targetInr: staffSalesTargetsTable.targetInr })
        .from(staffSalesTargetsTable)
        .where(and(eq(staffSalesTargetsTable.month, month), inArray(staffSalesTargetsTable.staffId, staffIds))),
      db
        .select({
          staffId: sql<number>`COALESCE(${packageBookingsTable.incentiveStaffId}, ${packageBookingsTable.enrolledByStaffId})`,
          amountInr: packageBookingsTable.amountInr,
        })
        .from(packageBookingsTable)
        .where(and(
          eq(packageBookingsTable.gymId, gymId),
          eq(packageBookingsTable.status, "paid"),
          gte(packageBookingsTable.paidAt, start),
          lt(packageBookingsTable.paidAt, end),
          inArray(sql`COALESCE(${packageBookingsTable.incentiveStaffId}, ${packageBookingsTable.enrolledByStaffId})`, staffIds),
        )),
      pool.query<{ staffId: number; amountInr: number }>(
        `SELECT created_by_staff_id AS "staffId", COALESCE(SUM(paid_inr), 0)::float8 AS "amountInr"
           FROM member_bills
          WHERE gym_id = $1 AND created_by_staff_id = ANY($2::int[]) AND paid_inr > 0
            AND created_at >= $3::timestamptz AND created_at < $4::timestamptz
          GROUP BY created_by_staff_id`,
        [gymId, staffIds, start, end],
      ).then((result) => result.rows),
    ]);
    const targetByStaff = new Map(targets.map((row) => [row.staffId, row.targetInr]));
    const salesByStaff = new Map<number, number>();
    for (const row of [...onlineSales, ...deskBills]) {
      salesByStaff.set(Number(row.staffId), (salesByStaff.get(Number(row.staffId)) ?? 0) + Number(row.amountInr || 0));
    }
    const pct = (achieved: number, target: number | null) =>
      target !== null && target > 0 ? Math.floor((achieved / target) * 1000) / 10 : null;
    const roles = TEAM_TARGET_ROLES.map((role) => {
      const inRole = members.filter((row) => role.categories.includes(row.staffCategory ?? ""));
      const withTarget = inRole.filter((row) => targetByStaff.has(row.id));
      const targetInr = withTarget.length ? withTarget.reduce((t, row) => t + (targetByStaff.get(row.id) ?? 0), 0) : null;
      const achievedInr = Math.round(inRole.reduce((t, row) => t + (salesByStaff.get(row.id) ?? 0), 0));
      return {
        key: role.key,
        label: role.label,
        staffCount: inRole.length,
        targetsSet: withTarget.length,
        targetInr,
        achievedInr,
        progressPct: pct(achievedInr, targetInr),
      };
    });
    const totalTargetSet = roles.some((role) => role.targetInr !== null);
    const totalTargetInr = totalTargetSet ? roles.reduce((t, role) => t + (role.targetInr ?? 0), 0) : null;
    const totalAchievedInr = roles.reduce((t, role) => t + role.achievedInr, 0);
    res.json({
      month,
      updatedAt: new Date().toISOString(),
      roles,
      total: {
        staffCount: members.length,
        targetInr: totalTargetInr,
        achievedInr: totalAchievedInr,
        progressPct: pct(totalAchievedInr, totalTargetInr),
      },
    });
  },
);

/**
 * Branch tiles for the staff dashboard (same cards as the branch Sales 360).
 * Always scoped to the staff account's own assigned branch; each block is
 * only returned when its switch is on (null otherwise).
 */
router.get(
  "/staff/dashboard/branch",
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (!hasStaffPermission(staff.permissions, "staff.dashboard")) {
      res.status(403).json({ error: "Permission denied", required: "staff.dashboard" });
      return;
    }
    if (staff.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account" });
      return;
    }
    const gymId = staff.gymId;
    const [gym] = await db
      .select({ name: gymsTable.name })
      .from(gymsTable)
      .where(eq(gymsTable.id, gymId));
    if (!gym) {
      res.status(403).json({ error: "The assigned branch is unavailable" });
      return;
    }
    const canSales = hasStaffPermission(staff.permissions, "sales.dashboard");
    const canTarget = canSales && hasStaffPermission(staff.permissions, "sales.target");
    const month = istToday().slice(0, 7);
    const start = new Date(`${month}-01T00:00:00+05:30`);
    const [year, monthNumber] = month.split("-").map(Number);
    const nextMonth = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
    const end = new Date(`${nextMonth}-01T00:00:00+05:30`);

    await ensureMemberBillsTable();
    const [team, ptRows, importedPtSales, ptDeskBills, ptEnquiries, targetBlock] = await Promise.all([
      db
        .select({ id: staffTable.id })
        .from(staffTable)
        .where(and(eq(staffTable.gymId, gymId), eq(staffTable.isActive, true))),
      canSales
        ? db
            .select({
              amountInr: trainerBookingsTable.amountInr,
              status: trainerBookingsTable.status,
              paidAt: trainerBookingsTable.paidAt,
              createdAt: trainerBookingsTable.createdAt,
            })
            .from(trainerBookingsTable)
            .where(and(
              eq(trainerBookingsTable.gymId, gymId),
              inArray(trainerBookingsTable.status, ["pending", "paid"]),
            ))
        : Promise.resolve([] as { amountInr: number; status: string; paidAt: Date | null; createdAt: Date }[]),
      canSales ? listImportedPtSalesForGyms([gymId]) : Promise.resolve([]),
      canSales
        ? pool.query<{ amountInr: number; at: Date }>(
            `SELECT ROUND(paid_inr)::int AS "amountInr", created_at AS at
               FROM member_bills
              WHERE gym_id = $1
                AND paid_inr > 0
                AND trainer_booking_id IS NULL
                AND (bill_type = 'package' OR items::text ~* '(personal\\s*train|\\bpt\\b)')`,
            [gymId],
          ).then((r) => r.rows)
        : Promise.resolve([] as { amountInr: number; at: Date }[]),
      canSales ? fetchTrainerEnquiryRows([gymId]) : Promise.resolve([] as { status: string }[]),
      canTarget ? staffTargetBlock(staff.id, gymId) : Promise.resolve(null),
    ]);

    const sum = (rows: { amountInr: number }[]) => rows.reduce((total, row) => total + (row.amountInr || 0), 0);
    const paidPt = ptRows.filter((row) => row.status === "paid");
    const pendingPt = ptRows.filter((row) => row.status === "pending");
    res.json({
      gymId,
      gymName: gym.name,
      month,
      activeTeam: team.length,
      pt: canSales
        ? {
            paid: [
              ...paidPt.map((row) => ({ amountInr: row.amountInr, at: (row.paidAt ?? row.createdAt).toISOString() })),
              ...importedPtSales.map((row) => ({ amountInr: row.amountInr, at: row.at })),
              ...ptDeskBills.map((row) => ({ amountInr: row.amountInr, at: new Date(row.at).toISOString() })),
            ],
            pendingInr: sum(pendingPt),
            pendingCount: pendingPt.length,
            leads: ptEnquiries.filter((row) => row.status === "enquiry").length,
          }
        : null,
      target: targetBlock,
    });
  },
);

/**
 * One Sales staff member's monthly target block (IST month): paid online memberships
 * attributed to them + desk bills they recorded, scored with the Incentives Lab slabs.
 */
export async function staffTargetBlock(staffId: number, gymId: number) {
  const month = istToday().slice(0, 7);
  const start = new Date(`${month}-01T00:00:00+05:30`);
  const [year, monthNumber] = month.split("-").map(Number);
  const nextMonth = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
  const end = new Date(`${nextMonth}-01T00:00:00+05:30`);
  await ensureMemberBillsTable();
  const [ownMembership, ownTarget, self, deskBills, structure] = await Promise.all([
    db
      .select({ amountInr: packageBookingsTable.amountInr })
      .from(packageBookingsTable)
      .where(and(
        eq(packageBookingsTable.gymId, gymId),
        eq(packageBookingsTable.status, "paid"),
        gte(packageBookingsTable.paidAt, start),
        lt(packageBookingsTable.paidAt, end),
        sql`COALESCE(${packageBookingsTable.incentiveStaffId}, ${packageBookingsTable.enrolledByStaffId}) = ${staffId}`,
      )),
    db
      .select({ targetInr: staffSalesTargetsTable.targetInr })
      .from(staffSalesTargetsTable)
      .where(and(eq(staffSalesTargetsTable.staffId, staffId), eq(staffSalesTargetsTable.month, month))),
    db
      .select({ incentiveRatePct: staffTable.incentiveRatePct })
      .from(staffTable)
      .where(eq(staffTable.id, staffId)),
    pool.query<{ total: number }>(
      `SELECT COALESCE(SUM(paid_inr), 0)::float8 AS total FROM member_bills
        WHERE gym_id = $1 AND created_by_staff_id = $2 AND paid_inr > 0 AND created_at >= $3 AND created_at < $4`,
      [gymId, staffId, start, end],
    ),
    getIncentiveStructure(),
  ]);
  const online = ownMembership.reduce((total, row) => total + (row.amountInr || 0), 0);
  const baseMine = staffMembershipSalesTargetMetrics({
    membershipSalesInr: Math.round(online + Number(deskBills.rows[0]?.total ?? 0)),
    targetInr: ownTarget[0]?.targetInr ?? null,
    incentiveRatePct: self[0]?.incentiveRatePct ?? null,
  });
  const breakdown = calculateSlabIncentive({ targetInr: baseMine.targetInr, salesInr: baseMine.paidSalesInr, structure });
  const mine = {
    ...baseMine,
    // Unrounded (2 dp) so 99.75% never shows as 100% while still in the below-100% slab.
    achievementPct: breakdown ? breakdown.achievementPct : baseMine.achievementPct,
    incentiveRatePct: breakdown ? breakdown.slabRatePct : null,
    incentiveEarningsInr: breakdown ? breakdown.totalIncentiveInr : null,
  };
  return { month, mine, breakdown, structure };
}

/** "Sales Target & Incentive" staff page: own branch only, behind the sales.target switch. */
router.get(
  "/staff/sales-target",
  async (req: Request, res: Response): Promise<void> => {
    const staff = await loadStaffOrUnauthorized(req, res);
    if (!staff) return;
    if (!hasStaffPermission(staff.permissions, "sales.target")) {
      res.status(403).json({ error: "Permission denied", required: "sales.target" });
      return;
    }
    if (staff.gymId === null) {
      res.status(403).json({ error: "A branch must be assigned to this staff account" });
      return;
    }
    const [gym] = await db.select({ name: gymsTable.name }).from(gymsTable).where(eq(gymsTable.id, staff.gymId));
    if (!gym) {
      res.status(403).json({ error: "The assigned branch is unavailable" });
      return;
    }
    res.json({ gymId: staff.gymId, gymName: gym.name, ...(await staffTargetBlock(staff.id, staff.gymId)) });
  },
);

function validSalesMonth(value: unknown): string | null {
  return typeof value === "string" &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
    ? value
    : null;
}

export default router;
