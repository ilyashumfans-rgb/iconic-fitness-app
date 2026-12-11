import { Router, type IRouter, type Request, type Response } from "express";
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import {
  adminsTable,
  branchReviewsTable,
  checkinsTable,
  complaintsTable,
  db,
  gymsTable,
  leadsTable,
  packageBookingsTable,
  pool,
  trainerBookingsTable,
} from "@workspace/db";
import { requireAdminRole } from "../lib/adminAuth";
import { ensureMemberBillsTable } from "../lib/memberBills";
import {
  listImportedMembershipSalesForGyms,
  listImportedPtSalesForGyms,
} from "../lib/memberDirectoryStore";

const router: IRouter = Router();

const loadAdminRole = async (id: number): Promise<string | undefined> => {
  const [row] = await db
    .select({ role: adminsTable.role })
    .from(adminsTable)
    .where(eq(adminsTable.id, id))
    .limit(1);
  return row?.role;
};
const adminRoleGuard = requireAdminRole(loadAdminRole);

const DATE_RANGES = ["today", "week", "month", "all_time"] as const;
type DateRange = (typeof DATE_RANGES)[number];

type Scope = {
  range: DateRange;
  city: string | null;
  gymId: number | null;
};

type Branch = {
  gymId: number;
  businessName: string;
  city: string;
  branch: string;
};

type RevenueValues = {
  salesInr: number;
  collectedInr: number;
  pendingInr: number;
  membershipSalesInr: number;
  ptSalesInr: number;
};

type OnlineRevenueGroup = {
  gymId: number;
  status: string;
  amountInr: number | null;
  kind?: "membership" | "pt";
};

type DeskBillRevenueGroup = {
  gymId: number;
  salesInr: number | null;
  collectedInr: number | null;
  pendingInr: number | null;
  membershipSalesInr?: number | null;
  ptSalesInr?: number | null;
};

type DeskBillLine = {
  serviceName?: string;
  description?: string;
  totalInr?: number;
};

const PT_SERVICE_PATTERN = /\bpt\b|personal[\s_-]*train/i;

export function splitDeskBillSales(
  totalInr: number,
  items: unknown,
  trainerBookingId: number | null = null,
): { membershipSalesInr: number; ptSalesInr: number } {
  const roundedTotal = Math.round(Number(totalInr) || 0);
  if (roundedTotal <= 0) return { membershipSalesInr: 0, ptSalesInr: 0 };
  if (trainerBookingId !== null) return { membershipSalesInr: 0, ptSalesInr: roundedTotal };
  const lines: DeskBillLine[] = Array.isArray(items) ? (items as DeskBillLine[]) : [];
  let ptLineSum = 0;
  let membershipLineSum = 0;
  for (const line of lines) {
    const amount = Number(line?.totalInr);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const label = line?.serviceName?.trim() || line?.description || "";
    if (PT_SERVICE_PATTERN.test(label)) ptLineSum += amount;
    else membershipLineSum += amount;
  }
  const lineTotal = ptLineSum + membershipLineSum;
  const allPt =
    lines.length > 0 &&
    lines.every((line) => PT_SERVICE_PATTERN.test(line?.serviceName?.trim() || line?.description || ""));
  const ptSalesInr = lineTotal > 0 ? Math.round((roundedTotal * ptLineSum) / lineTotal) : allPt ? roundedTotal : 0;
  return {
    membershipSalesInr: roundedTotal - ptSalesInr,
    ptSalesInr,
  };
}

type LeadCountGroup = {
  gymId: number;
  total: number;
  open: number;
  converted: number;
  lost: number;
  followUps: number;
};

export function centralPanelFilterBranches<T extends Branch>(
  branches: T[],
  scope: Pick<Scope, "city" | "gymId">,
): T[] {
  return branches.filter(
    (branch) =>
      (!scope.city || branch.city === scope.city) &&
      (scope.gymId === null || branch.gymId === scope.gymId),
  );
}

export function centralPanelRevenueRows(
  branches: Branch[],
  onlineGroups: OnlineRevenueGroup[],
  deskBillGroups: DeskBillRevenueGroup[],
): (Branch & RevenueValues)[] {
  const metrics = new Map<number, RevenueValues>(
    branches.map((branch) => [
      branch.gymId,
      { salesInr: 0, collectedInr: 0, pendingInr: 0, membershipSalesInr: 0, ptSalesInr: 0 },
    ]),
  );

  for (const row of onlineGroups) {
    const metricsForBranch = metrics.get(row.gymId);
    if (!metricsForBranch) continue;
    const amount = Number(row.amountInr ?? 0);
    if (row.status === "paid" || row.status === "pending") {
      metricsForBranch.salesInr += amount;
      if (row.status === "paid") metricsForBranch.collectedInr += amount;
      else metricsForBranch.pendingInr += amount;
      if (row.kind === "pt") metricsForBranch.ptSalesInr += amount;
      else metricsForBranch.membershipSalesInr += amount;
    }
  }

  for (const row of deskBillGroups) {
    const metricsForBranch = metrics.get(row.gymId);
    if (!metricsForBranch) continue;
    const sales = Number(row.salesInr ?? 0);
    metricsForBranch.salesInr += sales;
    metricsForBranch.collectedInr += Number(row.collectedInr ?? 0);
    metricsForBranch.pendingInr += Number(row.pendingInr ?? 0);
    if (row.membershipSalesInr !== undefined || row.ptSalesInr !== undefined) {
      metricsForBranch.membershipSalesInr += Number(row.membershipSalesInr ?? 0);
      metricsForBranch.ptSalesInr += Number(row.ptSalesInr ?? 0);
    } else {
      metricsForBranch.membershipSalesInr += sales;
    }
  }

  return branches.map((branch) => ({
    ...branch,
    ...metrics.get(branch.gymId)!,
  }));
}

export function centralPanelRevenueTotals(
  rows: RevenueValues[],
): RevenueValues {
  return rows.reduce(
    (totals, row) => ({
      salesInr: totals.salesInr + row.salesInr,
      collectedInr: totals.collectedInr + row.collectedInr,
      pendingInr: totals.pendingInr + row.pendingInr,
      membershipSalesInr: totals.membershipSalesInr + row.membershipSalesInr,
      ptSalesInr: totals.ptSalesInr + row.ptSalesInr,
    }),
    { salesInr: 0, collectedInr: 0, pendingInr: 0, membershipSalesInr: 0, ptSalesInr: 0 },
  );
}

export function centralPanelLeadRows(
  branches: Branch[],
  groups: LeadCountGroup[],
  assignedTodayGroups: { gymId: number; count: number }[],
): (Branch & LeadCountGroup & { assignedToday: number })[] {
  const leadsByGym = new Map(groups.map((group) => [group.gymId, group]));
  const assignedTodayByGym = new Map(
    assignedTodayGroups.map((group) => [group.gymId, group.count]),
  );
  return branches.map((branch) => ({
    ...branch,
    ...(leadsByGym.get(branch.gymId) ?? {
      gymId: branch.gymId,
      total: 0,
      open: 0,
      converted: 0,
      lost: 0,
      followUps: 0,
    }),
    assignedToday: assignedTodayByGym.get(branch.gymId) ?? 0,
  }));
}

export function centralPanelLeadTotals(
  rows: { total: number; open: number; converted: number; lost: number; followUps: number; assignedToday: number }[],
) {
  return rows.reduce(
    (totals, row) => ({
      total: totals.total + row.total,
      open: totals.open + row.open,
      converted: totals.converted + row.converted,
      lost: totals.lost + row.lost,
      followUps: totals.followUps + row.followUps,
      assignedToday: totals.assignedToday + row.assignedToday,
    }),
    { total: 0, open: 0, converted: 0, lost: 0, followUps: 0, assignedToday: 0 },
  );
}

export function centralPanelDateWindow(
  range: DateRange,
  now = new Date(),
): { start: Date | null; end: Date | null } {
  if (range === "all_time") return { start: null, end: null };

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const [year, month, day] = today.split("-").map(Number);
  let startDay = new Date(Date.UTC(year!, month! - 1, day!));

  if (range === "week") {
    const daysSinceMonday = (startDay.getUTCDay() + 6) % 7;
    startDay.setUTCDate(startDay.getUTCDate() - daysSinceMonday);
  } else if (range === "month") {
    startDay = new Date(Date.UTC(year!, month! - 1, 1));
  }

  const toIstMidnight = (value: Date) =>
    new Date(value.getTime() - 330 * 60 * 1000);
  const endDay = new Date(startDay);
  if (range === "today") {
    endDay.setUTCDate(endDay.getUTCDate() + 1);
  } else if (range === "week") {
    endDay.setUTCDate(endDay.getUTCDate() + ((startDay.getUTCDay() + 6) % 7) + 7);
  } else {
    endDay.setUTCMonth(endDay.getUTCMonth() + 1, 1);
  }

  return { start: toIstMidnight(startDay), end: toIstMidnight(endDay) };
}

function parseScope(req: Request, res: Response): Scope | null {
  const rawRange = req.query.range;
  const range =
    typeof rawRange === "string" && rawRange.length > 0 ? rawRange : "today";
  if (!(DATE_RANGES as readonly string[]).includes(range)) {
    res.status(400).json({ error: "Invalid date range" });
    return null;
  }

  const rawCity = req.query.city;
  if (rawCity !== undefined && typeof rawCity !== "string") {
    res.status(400).json({ error: "Invalid city" });
    return null;
  }
  const city = typeof rawCity === "string" && rawCity.trim() ? rawCity.trim() : null;
  if (city && city.length > 120) {
    res.status(400).json({ error: "City is too long" });
    return null;
  }

  const rawGymId = req.query.gymId;
  let gymId: number | null = null;
  if (rawGymId !== undefined) {
    const parsed = Number(rawGymId);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      res.status(400).json({ error: "Invalid branch" });
      return null;
    }
    gymId = parsed;
  }
  return { range: range as DateRange, city, gymId };
}

async function scopedBranches(
  scope: Scope,
  res: Response,
): Promise<Branch[] | null> {
  const rows = await db
    .select({
      gymId: gymsTable.id,
      businessName: gymsTable.name,
      city: gymsTable.city,
      branch: gymsTable.area,
    })
    .from(gymsTable)
    .orderBy(asc(gymsTable.city), asc(gymsTable.name), asc(gymsTable.area));

  if (scope.gymId && !rows.some((row) => row.gymId === scope.gymId)) {
    res.status(400).json({ error: "Unknown branch" });
    return null;
  }
  return centralPanelFilterBranches(rows, scope);
}

function rangeConditions(
  column: SQLWrapper,
  range: DateRange,
): SQL[] {
  const { start, end } = centralPanelDateWindow(range);
  return [
    start ? gte(column, start) : undefined,
    end ? lt(column, end) : undefined,
  ].filter((condition): condition is SQL => condition !== undefined);
}

type SalesTrendPoint = {
  bucket: string;
  salesInr: number;
  collectedInr: number;
  pendingInr: number;
};

export function centralPanelTrendWindow(range: DateRange, now = new Date()): {
  start: Date;
  end: Date;
  buckets: string[];
} {
  const offsetMs = 330 * 60 * 1000;
  const istToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const [year, month, day] = istToday.split("-").map(Number);
  const currentHour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(now),
  );
  const formatHour = (instant: Date) =>
    `${new Date(instant.getTime() + offsetMs).toISOString().slice(0, 13)}:00`;
  const formatDay = (instant: Date) =>
    new Date(instant.getTime() + offsetMs).toISOString().slice(0, 10);
  const formatMonth = (instant: Date) =>
    new Date(instant.getTime() + offsetMs).toISOString().slice(0, 7);

  if (range === "today") {
    const start = centralPanelDateWindow("today", now).start!;
    return {
      start,
      end: now,
      buckets: Array.from({ length: currentHour + 1 }, (_, hour) =>
        formatHour(new Date(start.getTime() + hour * 60 * 60 * 1000)),
      ),
    };
  }
  if (range === "week" || range === "month") {
    const start = centralPanelDateWindow(range, now).start!;
    const todayStart = new Date(Date.UTC(year!, month! - 1, day!) - offsetMs);
    const count = Math.floor((todayStart.getTime() - start.getTime()) / 86400000) + 1;
    return {
      start,
      end: now,
      buckets: Array.from({ length: Math.max(1, count) }, (_, index) =>
        formatDay(new Date(start.getTime() + index * 86400000)),
      ),
    };
  }

  const firstMonthIndex = month! - 12;
  const firstMonthStart = new Date(Date.UTC(year!, firstMonthIndex, 1) - offsetMs);
  const buckets = Array.from({ length: 12 }, (_, index) =>
    formatMonth(new Date(Date.UTC(year!, firstMonthIndex + index, 1) - offsetMs)),
  );
  return {
    start: firstMonthStart,
    end: now,
    buckets,
  };
}

function trendBucketExpression(column: SQLWrapper, range: DateRange): SQL<string> {
  if (range === "today") {
    return sql<string>`to_char(date_trunc('hour', ${column} AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD"T"HH24:00')`;
  }
  if (range === "all_time") {
    return sql<string>`to_char(date_trunc('month', ${column} AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM')`;
  }
  return sql<string>`to_char(${column} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`;
}

function addGroupCount(
  rows: Map<number, Record<string, number>>,
  gymId: number,
  key: string,
  amount: number,
): void {
  const row = rows.get(gymId) ?? {};
  row[key] = (row[key] ?? 0) + amount;
  rows.set(gymId, row);
}

router.get(
  "/admin/central-panel/filters",
  adminRoleGuard,
  async (_req: Request, res: Response): Promise<void> => {
    const branches = await db
      .select({
        gymId: gymsTable.id,
        businessName: gymsTable.name,
        city: gymsTable.city,
        branch: gymsTable.area,
      })
      .from(gymsTable)
      .orderBy(asc(gymsTable.city), asc(gymsTable.name), asc(gymsTable.area));
    const cities = [...new Set(branches.map((branch) => branch.city).filter(Boolean))];
    res.json({ cities, branches });
  },
);

router.get(
  "/admin/central-panel/revenue",
  adminRoleGuard,
  async (req: Request, res: Response): Promise<void> => {
    const scope = parseScope(req, res);
    if (!scope) return;
    const branches = await scopedBranches(scope, res);
    if (!branches) return;

    const gymIds = branches.map((branch) => branch.gymId);
    const onlineRevenueGroups: OnlineRevenueGroup[] = [];
    let deskBillGroups: DeskBillRevenueGroup[] = [];
    const trend = centralPanelTrendWindow(scope.range);
    const trendMap = new Map<string, SalesTrendPoint>(
      trend.buckets.map((bucket) => [
        bucket,
        { bucket, salesInr: 0, collectedInr: 0, pendingInr: 0 },
      ]),
    );

    if (gymIds.length > 0) {
      const packageGroups = await db
        .select({
          gymId: packageBookingsTable.gymId,
          status: packageBookingsTable.status,
          amountInr: sql<number>`coalesce(sum(${packageBookingsTable.amountInr}), 0)::int`,
        })
        .from(packageBookingsTable)
        .where(
          and(
            inArray(packageBookingsTable.gymId, gymIds),
            ...rangeConditions(packageBookingsTable.createdAt, scope.range),
          ),
        )
        .groupBy(packageBookingsTable.gymId, packageBookingsTable.status);
      const trainerGroups = await db
        .select({
          gymId: trainerBookingsTable.gymId,
          status: trainerBookingsTable.status,
          amountInr: sql<number>`coalesce(sum(${trainerBookingsTable.amountInr}), 0)::int`,
        })
        .from(trainerBookingsTable)
        .where(
          and(
            inArray(trainerBookingsTable.gymId, gymIds),
            ...rangeConditions(trainerBookingsTable.createdAt, scope.range),
          ),
        )
        .groupBy(trainerBookingsTable.gymId, trainerBookingsTable.status);

      onlineRevenueGroups.push(
        ...packageGroups.map((row) => ({ ...row, kind: "membership" as const })),
        ...trainerGroups.map((row) => ({ ...row, kind: "pt" as const })),
      );

      await ensureMemberBillsTable();
      const { start, end } = centralPanelDateWindow(scope.range);
      const deskBillRows = await pool.query<{
        gymId: number;
        totalInr: number;
        paidInr: number;
        pendingInr: number;
        items: unknown;
        trainerBookingId: number | null;
      }>(
        `SELECT gym_id AS "gymId",
                total_inr::float8 AS "totalInr",
                paid_inr::float8 AS "paidInr",
                pending_inr::float8 AS "pendingInr",
                items,
                trainer_booking_id AS "trainerBookingId"
         FROM member_bills
         WHERE gym_id = ANY($1::int[])
           AND ($2::timestamptz IS NULL OR created_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR created_at < $3::timestamptz)`,
        [gymIds, start, end],
      );
      const deskByGym = new Map<
        number,
        { total: number; paid: number; pending: number; membership: number; pt: number }
      >();
      for (const bill of deskBillRows.rows) {
        const cur = deskByGym.get(bill.gymId) ?? {
          total: 0,
          paid: 0,
          pending: 0,
          membership: 0,
          pt: 0,
        };
        const split = splitDeskBillSales(bill.totalInr, bill.items, bill.trainerBookingId);
        cur.total += Number(bill.totalInr ?? 0);
        cur.paid += Number(bill.paidInr ?? 0);
        cur.pending += Number(bill.pendingInr ?? 0);
        cur.membership += split.membershipSalesInr;
        cur.pt += split.ptSalesInr;
        deskByGym.set(bill.gymId, cur);
      }
      deskBillGroups = [...deskByGym.entries()].map(([gymId, v]) => ({
        gymId,
        salesInr: Math.round(v.total),
        collectedInr: Math.round(v.paid),
        pendingInr: Math.round(v.pending),
        membershipSalesInr: Math.round(v.membership),
        ptSalesInr: Math.round(v.pt),
      }));

      const onlineTrendGroups = await Promise.all([
        db
          .select({
            bucket: trendBucketExpression(packageBookingsTable.createdAt, scope.range),
            status: packageBookingsTable.status,
            amountInr: sql<number>`coalesce(sum(${packageBookingsTable.amountInr}), 0)::int`,
          })
          .from(packageBookingsTable)
          .where(
            and(
              inArray(packageBookingsTable.gymId, gymIds),
              gte(packageBookingsTable.createdAt, trend.start),
              lt(packageBookingsTable.createdAt, trend.end),
            ),
          )
          .groupBy(trendBucketExpression(packageBookingsTable.createdAt, scope.range), packageBookingsTable.status),
        db
          .select({
            bucket: trendBucketExpression(trainerBookingsTable.createdAt, scope.range),
            status: trainerBookingsTable.status,
            amountInr: sql<number>`coalesce(sum(${trainerBookingsTable.amountInr}), 0)::int`,
          })
          .from(trainerBookingsTable)
          .where(
            and(
              inArray(trainerBookingsTable.gymId, gymIds),
              gte(trainerBookingsTable.createdAt, trend.start),
              lt(trainerBookingsTable.createdAt, trend.end),
            ),
          )
          .groupBy(trendBucketExpression(trainerBookingsTable.createdAt, scope.range), trainerBookingsTable.status),
      ]);
      for (const group of onlineTrendGroups.flat()) {
        const point = trendMap.get(group.bucket);
        const amount = Number(group.amountInr ?? 0);
        if (!point || (group.status !== "paid" && group.status !== "pending")) continue;
        point.salesInr += amount;
        if (group.status === "paid") point.collectedInr += amount;
        else point.pendingInr += amount;
      }

      const deskBillTrend = await pool.query<{
        bucket: string;
        salesInr: number;
        collectedInr: number;
        pendingInr: number;
      }>(
        `SELECT ${scope.range === "today"
          ? `to_char(date_trunc('hour', created_at AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD"T"HH24:00')`
          : scope.range === "all_time"
            ? `to_char(date_trunc('month', created_at AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM')`
            : `to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`} AS bucket,
                round(coalesce(sum(total_inr), 0))::int AS "salesInr",
                round(coalesce(sum(paid_inr), 0))::int AS "collectedInr",
                round(coalesce(sum(pending_inr), 0))::int AS "pendingInr"
         FROM member_bills
         WHERE gym_id = ANY($1::int[])
           AND created_at >= $2::timestamptz
           AND created_at < $3::timestamptz
         GROUP BY bucket`,
        [gymIds, trend.start, trend.end],
      );
      for (const row of deskBillTrend.rows) {
        const point = trendMap.get(row.bucket);
        if (!point) continue;
        point.salesInr += Number(row.salesInr ?? 0);
        point.collectedInr += Number(row.collectedInr ?? 0);
        point.pendingInr += Number(row.pendingInr ?? 0);
      }

      const [importedMemberships, importedPt] = await Promise.all([
        listImportedMembershipSalesForGyms(gymIds),
        listImportedPtSalesForGyms(gymIds),
      ]);
      const inRange = (iso: string) => {
        const ms = new Date(iso).getTime();
        if (!Number.isFinite(ms)) return false;
        if (start && ms < start.getTime()) return false;
        if (end && ms >= end.getTime()) return false;
        return true;
      };
      const addImportedTrend = (saleDate: string, amountInr: number) => {
        const bucket =
          scope.range === "today"
            ? trendMap.has(`${saleDate}T12:00`)
              ? `${saleDate}T12:00`
              : trend.buckets[trend.buckets.length - 1]
            : scope.range === "all_time"
              ? saleDate.slice(0, 7)
              : saleDate;
        const point = bucket ? trendMap.get(bucket) : undefined;
        if (!point) return;
        point.salesInr += amountInr;
        point.collectedInr += amountInr;
      };
      for (const sale of importedMemberships) {
        if (!inRange(sale.at)) continue;
        onlineRevenueGroups.push({
          gymId: sale.gymId,
          status: "paid",
          amountInr: sale.amountInr,
          kind: "membership",
        });
        addImportedTrend(sale.saleDate, sale.amountInr);
      }
      for (const sale of importedPt) {
        if (!inRange(sale.at)) continue;
        onlineRevenueGroups.push({
          gymId: sale.gymId,
          status: "paid",
          amountInr: sale.amountInr,
          kind: "pt",
        });
        addImportedTrend(sale.saleDate, sale.amountInr);
      }
    }

    const rows = centralPanelRevenueRows(
      branches,
      onlineRevenueGroups,
      deskBillGroups,
    );
    res.json({
      sourceNote:
        "GYMCO membership and PT checkouts plus desk bills. Failed online payments are excluded; desk bills include total, paid, and pending amounts. Trend buckets use record creation time in IST, which may differ from payment time.",
      totals: centralPanelRevenueTotals(rows),
      trend: [...trendMap.values()],
      trendNote:
        scope.range === "all_time"
          ? "Monthly sales trend for the latest 12 months; headline totals cover all time."
          : scope.range === "today"
            ? "Hourly sales trend for today (IST)."
            : "Daily sales trend for the selected period (IST).",
      rows,
    });
  },
);

router.get(
  "/admin/central-panel/leads",
  adminRoleGuard,
  async (req: Request, res: Response): Promise<void> => {
    const scope = parseScope(req, res);
    if (!scope) return;
    const branches = await scopedBranches(scope, res);
    if (!branches) return;
    const gymIds = branches.map((branch) => branch.gymId);
    const counts: LeadCountGroup[] = [];
    const assignedToday: { gymId: number; count: number }[] = [];

    if (gymIds.length > 0) {
      const groups = await db
        .select({
          gymId: leadsTable.gymId,
          total: sql<number>`count(*)::int`,
          open: sql<number>`count(*) FILTER (WHERE ${inArray(leadsTable.status, ["new", "contacted", "qualified"])})::int`,
          converted: sql<number>`count(*) FILTER (WHERE ${eq(leadsTable.status, "converted")})::int`,
          lost: sql<number>`count(*) FILTER (WHERE ${eq(leadsTable.status, "lost")})::int`,
          followUps: sql<number>`count(*) FILTER (
            WHERE ${inArray(leadsTable.status, ["new", "contacted", "qualified"])}
              AND coalesce(${leadsTable.partnerEnquiry}->>'followUpAt', '') <> ''
          )::int`,
        })
        .from(leadsTable)
        .where(
          and(
            inArray(leadsTable.gymId, gymIds),
            ...rangeConditions(leadsTable.createdAt, scope.range),
          ),
        )
        .groupBy(leadsTable.gymId);
      for (const group of groups) {
        if (group.gymId === null) continue;
        counts.push({
          gymId: group.gymId,
          total: Number(group.total),
          open: Number(group.open),
          converted: Number(group.converted),
          lost: Number(group.lost),
          followUps: Number(group.followUps),
        });
      }

      const { start, end } = centralPanelDateWindow("today");
      if (start && end) {
        const assignedGroups = await db
          .select({
            gymId: leadsTable.gymId,
            count: sql<number>`count(*)::int`,
          })
          .from(leadsTable)
          .where(
            and(
              inArray(leadsTable.gymId, gymIds),
              gte(leadsTable.assignedAt, start),
              lt(leadsTable.assignedAt, end),
              sql`trim(${leadsTable.assignedTo}) <> ''`,
            ),
          )
          .groupBy(leadsTable.gymId);
        for (const group of assignedGroups) {
          if (group.gymId !== null) {
            assignedToday.push({
              gymId: group.gymId,
              count: Number(group.count),
            });
          }
        }
      }
    }

    const rows = centralPanelLeadRows(branches, counts, assignedToday);
    res.json({
      totals: centralPanelLeadTotals(rows),
      rows,
    });
  },
);

router.get(
  "/admin/central-panel/clients",
  adminRoleGuard,
  async (req: Request, res: Response): Promise<void> => {
    const scope = parseScope(req, res);
    if (!scope) return;
    const branches = await scopedBranches(scope, res);
    if (!branches) return;
    const gymIds = branches.map((branch) => branch.gymId);
    const clientsByGym = new Map<number, Set<string>>();

    if (gymIds.length > 0) {
      const [packageRows, trainerRows] = await Promise.all([
        db
          .select({
            gymId: packageBookingsTable.gymId,
            userId: packageBookingsTable.userId,
            mobile: packageBookingsTable.mobile,
          })
          .from(packageBookingsTable)
          .where(
            and(
              inArray(packageBookingsTable.gymId, gymIds),
              eq(packageBookingsTable.status, "paid"),
              ...rangeConditions(packageBookingsTable.createdAt, scope.range),
            ),
          ),
        db
          .select({
            gymId: trainerBookingsTable.gymId,
            userId: trainerBookingsTable.userId,
            mobile: trainerBookingsTable.mobile,
          })
          .from(trainerBookingsTable)
          .where(
            and(
              inArray(trainerBookingsTable.gymId, gymIds),
              eq(trainerBookingsTable.status, "paid"),
              ...rangeConditions(trainerBookingsTable.createdAt, scope.range),
            ),
          ),
      ]);

      for (const row of [...packageRows, ...trainerRows]) {
        const digits = (row.mobile ?? "").replace(/\D/g, "");
        const identity =
          digits.length >= 10
            ? `mobile:${digits.slice(-10)}`
            : row.userId !== null
              ? `user:${row.userId}`
              : null;
        if (!identity) continue;
        const members = clientsByGym.get(row.gymId) ?? new Set<string>();
        members.add(identity);
        clientsByGym.set(row.gymId, members);
      }
    }

    const rows = branches.map((branch) => ({
      ...branch,
      clients: clientsByGym.get(branch.gymId)?.size ?? 0,
    }));
    res.json({
      sourceNote:
        "Distinct clients with paid GYMCO membership or PT purchases in the selected period.",
      totalClients: rows.reduce((sum, row) => sum + row.clients, 0),
      rows,
    });
  },
);

router.get(
  "/admin/central-panel/check-ins",
  adminRoleGuard,
  async (req: Request, res: Response): Promise<void> => {
    const scope = parseScope(req, res);
    if (!scope) return;
    const branches = await scopedBranches(scope, res);
    if (!branches) return;
    const gymIds = branches.map((branch) => branch.gymId);
    const counts = new Map<number, number>();

    if (gymIds.length > 0) {
      const groups = await db
        .select({
          gymId: checkinsTable.gymId,
          count: sql<number>`count(*)::int`,
        })
        .from(checkinsTable)
        .where(
          and(
            inArray(checkinsTable.gymId, gymIds),
            ...rangeConditions(checkinsTable.checkedInAt, scope.range),
          ),
        )
        .groupBy(checkinsTable.gymId);
      for (const group of groups) {
        counts.set(group.gymId, Number(group.count));
      }
    }

    const rows = branches.map((branch) => ({
      ...branch,
      checkIns: counts.get(branch.gymId) ?? 0,
    }));
    res.json({
      totalCheckIns: rows.reduce((sum, row) => sum + row.checkIns, 0),
      rows,
    });
  },
);

router.get(
  "/admin/central-panel/support",
  adminRoleGuard,
  async (req: Request, res: Response): Promise<void> => {
    const scope = parseScope(req, res);
    if (!scope) return;
    const branches = await scopedBranches(scope, res);
    if (!branches) return;
    const gymIds = branches.map((branch) => branch.gymId);
    const counts = new Map<number, Record<string, number>>();

    if (gymIds.length > 0) {
      const groups = await db
        .select({
          gymId: complaintsTable.gymId,
          status: complaintsTable.status,
          count: sql<number>`count(*)::int`,
        })
        .from(complaintsTable)
        .where(
          and(
            inArray(complaintsTable.gymId, gymIds),
            ...rangeConditions(complaintsTable.createdAt, scope.range),
          ),
        )
        .groupBy(complaintsTable.gymId, complaintsTable.status);
      for (const group of groups) {
        if (group.gymId === null) continue;
        addGroupCount(counts, group.gymId, group.status, Number(group.count));
      }
    }

    const rows = branches.map((branch) => {
      const branchCounts = counts.get(branch.gymId) ?? {};
      return {
        ...branch,
        raised: Object.values(branchCounts).reduce((sum, count) => sum + count, 0),
        open: branchCounts.open ?? 0,
        inProgress: branchCounts.in_progress ?? 0,
        resolved: branchCounts.resolved ?? 0,
      };
    });
    res.json({
      totals: rows.reduce(
        (totals, row) => ({
          raised: totals.raised + row.raised,
          open: totals.open + row.open,
          inProgress: totals.inProgress + row.inProgress,
          resolved: totals.resolved + row.resolved,
        }),
        { raised: 0, open: 0, inProgress: 0, resolved: 0 },
      ),
      rows,
    });
  },
);

router.get(
  "/admin/central-panel/feedback",
  adminRoleGuard,
  async (req: Request, res: Response): Promise<void> => {
    const scope = parseScope(req, res);
    if (!scope) return;
    const branches = await scopedBranches(scope, res);
    if (!branches) return;
    const gymIds = branches.map((branch) => branch.gymId);
    const metrics = new Map<number, { reviews: number; ratingTotal: number }>();

    if (gymIds.length > 0) {
      const groups = await db
        .select({
          gymId: branchReviewsTable.gymId,
          reviews: sql<number>`count(*)::int`,
          ratingTotal: sql<number>`coalesce(sum(${branchReviewsTable.rating}), 0)::float`,
        })
        .from(branchReviewsTable)
        .where(
          and(
            inArray(branchReviewsTable.gymId, gymIds),
            isNull(branchReviewsTable.trainerId),
            eq(branchReviewsTable.isSample, false),
            eq(branchReviewsTable.isPublished, true),
            ...rangeConditions(branchReviewsTable.createdAt, scope.range),
          ),
        )
        .groupBy(branchReviewsTable.gymId);
      for (const group of groups) {
        if (group.gymId === null) continue;
        metrics.set(group.gymId, {
          reviews: Number(group.reviews),
          ratingTotal: Number(group.ratingTotal),
        });
      }
    }

    const rows = branches.map((branch) => {
      const metric = metrics.get(branch.gymId);
      return {
        ...branch,
        reviews: metric?.reviews ?? 0,
        averageRating:
          metric && metric.reviews > 0
            ? Math.round((metric.ratingTotal / metric.reviews) * 100) / 100
            : null,
      };
    });
    const totalReviews = [...metrics.values()].reduce(
      (sum, metric) => sum + metric.reviews,
      0,
    );
    const ratingTotal = [...metrics.values()].reduce(
      (sum, metric) => sum + metric.ratingTotal,
      0,
    );
    res.json({
      totals: {
        reviews: totalReviews,
        averageRating:
          totalReviews > 0
            ? Math.round((ratingTotal / totalReviews) * 100) / 100
            : null,
      },
      rows,
    });
  },
);

export default router;
