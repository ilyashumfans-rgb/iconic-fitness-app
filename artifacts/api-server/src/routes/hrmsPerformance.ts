import { Router, type Request, type Response } from "express";
import { pool } from "@workspace/db";
import { hasStaffPermission } from "../lib/staffAuth";
import { calculateSlabIncentive, getIncentiveStructure } from "../lib/incentiveSlabs";
import { ensureMemberBillsTable } from "../lib/memberBills";
import {
  SCORECARD_ROLES,
  SCORECARD_ROLE_KEYS,
  appraisalBodySchema,
  dailyReportBodySchema,
  dailyReviewBodySchema,
  incentiveDecisionBodySchema,
  istMonthNow,
  istMonthWindow,
  monthSchema,
  redactMoney,
  roleAssignBodySchema,
  scorecardBodySchema,
  scoreAppraisal,
  targetsBodySchema,
  type ScorecardMeasure,
  type ScorecardRole,
} from "../lib/hrmsPerformance";
import {
  audit,
  authorizeHrms,
  companyScope,
  ensureHrmsTables,
  requireSignedInStaff,
  salaryAccess,
  type HrActor,
} from "./hrms";

const router = Router();

let ensured: Promise<void> | null = null;
function ensurePerformanceTables(): Promise<void> {
  ensured ??= (async () => {
    await ensureHrmsTables();
    await pool.query(`
      ALTER TABLE hr_employee_profiles ADD COLUMN IF NOT EXISTS scorecard_role text;

      CREATE TABLE IF NOT EXISTS hr_scorecard_templates (
        role_key text PRIMARY KEY,
        measures jsonb NOT NULL DEFAULT '[]'::jsonb,
        updated_by_kind text NOT NULL,
        updated_by_id integer NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS hr_daily_reports (
        id serial PRIMARY KEY,
        staff_id integer NOT NULL,
        gym_id integer,
        report_date date NOT NULL,
        summary text NOT NULL,
        tasks jsonb NOT NULL DEFAULT '[]'::jsonb,
        blockers text NOT NULL DEFAULT '',
        status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'approved', 'returned')),
        review_note text NOT NULL DEFAULT '',
        reviewed_by_kind text,
        reviewed_by_id integer,
        reviewed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS hr_daily_reports_staff_date_unique ON hr_daily_reports(staff_id, report_date);
      CREATE INDEX IF NOT EXISTS hr_daily_reports_gym_date_idx ON hr_daily_reports(gym_id, report_date DESC);

      CREATE TABLE IF NOT EXISTS hr_target_allocations (
        id serial PRIMARY KEY,
        month text NOT NULL,
        scope_type text NOT NULL CHECK (scope_type IN ('branch', 'employee')),
        gym_id integer,
        staff_id integer,
        measure_key text NOT NULL,
        target_value double precision NOT NULL,
        updated_by_kind text NOT NULL,
        updated_by_id integer NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS hr_target_allocations_unique
        ON hr_target_allocations(month, scope_type, COALESCE(gym_id, 0), COALESCE(staff_id, 0), measure_key);

      CREATE TABLE IF NOT EXISTS hr_appraisals (
        id serial PRIMARY KEY,
        staff_id integer NOT NULL,
        gym_id integer,
        month text NOT NULL,
        scorecard_role text,
        results jsonb NOT NULL DEFAULT '[]'::jsonb,
        overall_score double precision,
        manager_comment text NOT NULL DEFAULT '',
        status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'finalized')),
        updated_by_kind text NOT NULL,
        updated_by_id integer NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS hr_appraisals_staff_month_unique ON hr_appraisals(staff_id, month);

      CREATE TABLE IF NOT EXISTS hr_incentive_approvals (
        id serial PRIMARY KEY,
        staff_id integer NOT NULL,
        gym_id integer,
        month text NOT NULL,
        sales_inr integer NOT NULL,
        target_inr integer,
        slab text,
        amount_inr integer NOT NULL,
        breakdown jsonb NOT NULL DEFAULT '{}'::jsonb,
        status text NOT NULL CHECK (status IN ('approved', 'rejected')),
        note text NOT NULL DEFAULT '',
        decided_by_kind text NOT NULL,
        decided_by_id integer NOT NULL,
        decided_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS hr_incentive_approvals_staff_month_unique ON hr_incentive_approvals(staff_id, month);
    `);
  })().catch((error) => {
    ensured = null;
    throw error;
  });
  return ensured;
}

const roleLabel = new Map<string, string>(SCORECARD_ROLES.map((r) => [r.key, r.label]));

function can(actor: HrActor, permission: string): boolean {
  return actor.kind === "admin" || hasStaffPermission(actor.permissions, permission);
}

/** SQL fragment restricting `col` (a gym_id column) to the actor's scope. Pushes params. */
function scopeSql(actor: HrActor, col: string, params: unknown[]): string {
  if (companyScope(actor)) return "true";
  params.push(actor.gymId ?? -1);
  return `${col} = $${params.length}`;
}

function badRequest(res: Response, error: { issues?: { message: string }[] } | string): void {
  const message = typeof error === "string" ? error : error.issues?.[0]?.message ?? "Invalid request.";
  res.status(400).json({ error: message });
}

function monthFromQuery(req: Request): string | null {
  const raw = typeof req.query.month === "string" ? req.query.month : istMonthNow();
  const parsed = monthSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

async function loadScopedStaff(actor: HrActor, staffId: number) {
  const params: unknown[] = [staffId];
  const { rows } = await pool.query<{ id: number; name: string; gym_id: number | null; scorecard_role: string | null }>(
    `SELECT s.id, s.name, s.gym_id, p.scorecard_role FROM staff s
       LEFT JOIN hr_employee_profiles p ON p.staff_id = s.id
      WHERE s.id = $1 AND ${scopeSql(actor, "s.gym_id", params)} LIMIT 1`,
    params,
  );
  return rows[0];
}

/** Measure keys holding rupee amounts: sales_inr plus any scorecard measure with unit "inr". */
async function inrMeasureKeys(): Promise<Set<string>> {
  const keys = new Set<string>(["sales_inr"]);
  for (const list of (await loadTemplates()).values()) for (const m of list) if (m.unit === "inr") keys.add(m.key);
  return keys;
}

/** Deep redaction of rupee values (money-named keys, inr targets, inr measures) for audit details. */
function deepRedactMoney(value: unknown, inrKeys: Set<string>): unknown {
  if (Array.isArray(value)) return value.map((v) => deepRedactMoney(v, inrKeys));
  if (!value || typeof value !== "object") return value;
  const obj = value as Record<string, unknown>;
  const measureKey = obj.measureKey ?? obj.measure_key ?? obj.key;
  const isInrEntry = obj.unit === "inr" || (typeof measureKey === "string" && inrKeys.has(measureKey));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (/(inr|amount|breakdown|salary)/i.test(k)) out[k] = null;
    else if (isInrEntry && ["value", "target_value", "target", "achieved"].includes(k)) out[k] = null;
    else out[k] = deepRedactMoney(v, inrKeys);
  }
  return out;
}

async function loadTemplates(): Promise<Map<string, ScorecardMeasure[]>> {
  const { rows } = await pool.query<{ role_key: string; measures: ScorecardMeasure[] }>(
    `SELECT role_key, measures FROM hr_scorecard_templates`,
  );
  return new Map(rows.map((r) => [r.role_key, Array.isArray(r.measures) ? r.measures : []]));
}

// ── Meta ────────────────────────────────────────────────────────────────────
router.get("/hrms/performance/meta", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await authorizeHrms(req, res, "hr.dashboard");
  if (!actor) return;
  const params: unknown[] = [];
  const { rows: branches } = await pool.query<{ id: number; name: string }>(
    `SELECT id, name FROM gyms g WHERE ${scopeSql(actor, "g.id", params)} ORDER BY name`,
    params,
  );
  res.json({
    roles: SCORECARD_ROLES,
    branches,
    month: istMonthNow(),
    companyScope: companyScope(actor),
    salaryAccess: salaryAccess(actor),
    can: {
      scorecardsView: can(actor, "hr.scorecards.view") || can(actor, "hr.scorecards.manage"),
      scorecardsManage: can(actor, "hr.scorecards.manage"),
      dailyReview: can(actor, "hr.daily_reports.review"),
      targetsManage: can(actor, "hr.targets.manage"),
      branchTargets: can(actor, "hr.targets.manage") && companyScope(actor),
      appraisalsView: can(actor, "hr.appraisals.view") || can(actor, "hr.appraisals.manage"),
      appraisalsManage: can(actor, "hr.appraisals.manage"),
      incentivesView: can(actor, "hr.incentives.view") || can(actor, "hr.incentives.approve"),
      incentivesApprove: can(actor, "hr.incentives.approve"),
      executive: can(actor, "hr.executive.view"),
    },
  });
});

// ── Scorecards ──────────────────────────────────────────────────────────────
router.get("/hrms/scorecards", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await authorizeHrms(req, res, ["hr.scorecards.view", "hr.scorecards.manage", "hr.targets.manage", "hr.appraisals.manage"]);
  if (!actor) return;
  const { rows } = await pool.query<{ role_key: string; measures: ScorecardMeasure[]; updated_at: string }>(
    `SELECT role_key, measures, updated_at FROM hr_scorecard_templates`,
  );
  const byRole = new Map(rows.map((r) => [r.role_key, r]));
  res.json(SCORECARD_ROLES.map((role) => ({
    roleKey: role.key,
    label: role.label,
    measures: byRole.get(role.key)?.measures ?? [],
    updatedAt: byRole.get(role.key)?.updated_at ?? null,
  })));
});

router.put("/hrms/scorecards/:roleKey", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await authorizeHrms(req, res, "hr.scorecards.manage");
  if (!actor) return;
  const roleKey = String(req.params.roleKey);
  if (!SCORECARD_ROLE_KEYS.includes(roleKey as ScorecardRole)) return badRequest(res, "Unknown scorecard role.");
  const body = scorecardBodySchema.safeParse(req.body);
  if (!body.success) return badRequest(res, body.error);
  const before = await pool.query(`SELECT measures FROM hr_scorecard_templates WHERE role_key = $1`, [roleKey]);
  await pool.query(
    `INSERT INTO hr_scorecard_templates (role_key, measures, updated_by_kind, updated_by_id, updated_at)
     VALUES ($1, $2::jsonb, $3, $4, now())
     ON CONFLICT (role_key) DO UPDATE SET measures = EXCLUDED.measures,
       updated_by_kind = EXCLUDED.updated_by_kind, updated_by_id = EXCLUDED.updated_by_id, updated_at = now()`,
    [roleKey, JSON.stringify(body.data.measures), actor.kind, actor.id],
  );
  await audit(actor, "scorecard.updated", "scorecard", SCORECARD_ROLE_KEYS.indexOf(roleKey as ScorecardRole) + 1, {
    roleKey, before: before.rows[0]?.measures ?? [], after: body.data.measures,
  });
  res.json({ ok: true });
});

// ── Employee master (performance view, incl. corporate employees) ────────────
router.get("/hrms/performance/employees", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await authorizeHrms(req, res, ["hr.employees.view", "hr.scorecards.manage", "hr.targets.manage"]);
  if (!actor) return;
  const params: unknown[] = [];
  const { rows } = await pool.query(
    `SELECT s.id AS "staffId", s.name, s.employee_code AS "employeeCode", s.staff_category AS "staffCategory",
            s.gym_id AS "gymId", COALESCE(g.name, 'Corporate') AS "gymName",
            (s.is_active AND s.archived_at IS NULL) AS "isActive",
            COALESCE(p.designation, '') AS designation, COALESCE(p.department, '') AS department,
            p.scorecard_role AS "scorecardRole"
       FROM staff s LEFT JOIN gyms g ON g.id = s.gym_id
       LEFT JOIN hr_employee_profiles p ON p.staff_id = s.id
      WHERE ${scopeSql(actor, "s.gym_id", params)}
      ORDER BY (s.is_active AND s.archived_at IS NULL) DESC, s.gym_id NULLS FIRST, s.name`,
    params,
  );
  res.json(rows);
});

router.put("/hrms/performance/employees/:staffId/role", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await authorizeHrms(req, res, "hr.scorecards.manage");
  if (!actor) return;
  const staffId = Number(req.params.staffId);
  const body = roleAssignBodySchema.safeParse(req.body);
  if (!Number.isInteger(staffId) || !body.success) return badRequest(res, body.error ?? "Invalid employee.");
  const staff = await loadScopedStaff(actor, staffId);
  if (!staff) {
    res.status(404).json({ error: "Employee not found in your scope." });
    return;
  }
  await pool.query(
    `INSERT INTO hr_employee_profiles (staff_id, scorecard_role) VALUES ($1, $2)
     ON CONFLICT (staff_id) DO UPDATE SET scorecard_role = EXCLUDED.scorecard_role, updated_at = now()`,
    [staffId, body.data.scorecardRole],
  );
  await audit(actor, "profile.scorecard_role", "employee", staffId, {
    before: staff.scorecard_role, after: body.data.scorecardRole,
  });
  res.json({ ok: true });
});

// ── Daily task reports ──────────────────────────────────────────────────────
const dailyColumns = `r.id, r.staff_id AS "staffId", s.name AS "staffName", r.gym_id AS "gymId",
  COALESCE(g.name, 'Corporate') AS "gymName", to_char(r.report_date, 'YYYY-MM-DD') AS "reportDate",
  r.summary, r.tasks, r.blockers, r.status, r.review_note AS "reviewNote", r.reviewed_at AS "reviewedAt",
  r.created_at AS "createdAt", r.updated_at AS "updatedAt"`;

router.get("/hrms/daily-reports/mine", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await requireSignedInStaff(req, res);
  if (!actor) return;
  const { rows } = await pool.query(
    `SELECT ${dailyColumns} FROM hr_daily_reports r JOIN staff s ON s.id = r.staff_id
       LEFT JOIN gyms g ON g.id = r.gym_id
      WHERE r.staff_id = $1 ORDER BY r.report_date DESC LIMIT 60`,
    [actor.id],
  );
  res.json(rows);
});

router.post("/hrms/daily-reports/mine", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await requireSignedInStaff(req, res);
  if (!actor) return;
  const body = dailyReportBodySchema.safeParse(req.body);
  if (!body.success) return badRequest(res, body.error);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  if (body.data.reportDate > today) return badRequest(res, "Reports can't be submitted for a future date.");
  // Approved reports are locked; submitted or returned reports can be resubmitted.
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO hr_daily_reports (staff_id, gym_id, report_date, summary, tasks, blockers)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     ON CONFLICT (staff_id, report_date) DO UPDATE SET summary = EXCLUDED.summary, tasks = EXCLUDED.tasks,
       blockers = EXCLUDED.blockers, status = 'submitted', updated_at = now()
     WHERE hr_daily_reports.status <> 'approved'
     RETURNING id`,
    [actor.id, actor.gymId, body.data.reportDate, body.data.summary, JSON.stringify(body.data.tasks), body.data.blockers],
  );
  if (!rows[0]) {
    res.status(409).json({ error: "This day's report has already been approved and can't be changed." });
    return;
  }
  res.status(201).json({ id: rows[0].id });
});

router.get("/hrms/daily-reports", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await authorizeHrms(req, res, "hr.daily_reports.review");
  if (!actor) return;
  const params: unknown[] = [];
  const where = [scopeSql(actor, "r.gym_id", params)];
  if (typeof req.query.status === "string" && ["submitted", "approved", "returned"].includes(req.query.status)) {
    params.push(req.query.status);
    where.push(`r.status = $${params.length}`);
  }
  if (typeof req.query.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) {
    params.push(req.query.date);
    where.push(`r.report_date = $${params.length}::date`);
  }
  const { rows } = await pool.query(
    `SELECT ${dailyColumns} FROM hr_daily_reports r JOIN staff s ON s.id = r.staff_id
       LEFT JOIN gyms g ON g.id = r.gym_id
      WHERE ${where.join(" AND ")} ORDER BY r.report_date DESC, r.id DESC LIMIT 300`,
    params,
  );
  res.json(rows);
});

router.post("/hrms/daily-reports/:reportId/review", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await authorizeHrms(req, res, "hr.daily_reports.review");
  if (!actor) return;
  const reportId = Number(req.params.reportId);
  const body = dailyReviewBodySchema.safeParse(req.body);
  if (!Number.isInteger(reportId) || !body.success) return badRequest(res, body.error ?? "Invalid report.");
  const params: unknown[] = [reportId];
  const scope = scopeSql(actor, "gym_id", params);
  params.push(body.data.decision, body.data.note, actor.kind, actor.id, actor.kind === "staff" ? actor.id : -1);
  const n = params.length;
  const { rows } = await pool.query<{ id: number; staff_id: number }>(
    `UPDATE hr_daily_reports SET status = $${n - 4}, review_note = $${n - 3}, reviewed_by_kind = $${n - 2},
            reviewed_by_id = $${n - 1}, reviewed_at = now(), updated_at = now()
      WHERE id = $1 AND ${scope} AND staff_id <> $${n}
      RETURNING id, staff_id`,
    params,
  );
  if (!rows[0]) {
    res.status(404).json({ error: "Report not found in your scope, or it is your own report." });
    return;
  }
  await audit(actor, `daily_report.${body.data.decision}`, "daily_report", reportId, {
    staffId: rows[0].staff_id, note: body.data.note,
  });
  res.json({ ok: true });
});

// ── Monthly targets ─────────────────────────────────────────────────────────
router.get("/hrms/targets", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await authorizeHrms(req, res, "hr.targets.manage");
  if (!actor) return;
  const month = monthFromQuery(req);
  if (!month) return badRequest(res, "Use a YYYY-MM month.");
  const params: unknown[] = [month];
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT t.id, t.scope_type AS "scopeType", t.gym_id AS "gymId", t.staff_id AS "staffId",
              t.measure_key AS "measureKey", t.target_value AS value, t.updated_at AS "updatedAt"
         FROM hr_target_allocations t LEFT JOIN staff s ON s.id = t.staff_id
        WHERE t.month = $1 AND NOT (t.scope_type = 'employee' AND t.measure_key = 'sales_inr')
          AND ${scopeSql(actor, "COALESCE(t.gym_id, s.gym_id)", params)}
       UNION ALL
       -- The Sales monthly target is the single source of truth for employee sales targets.
       SELECT -st.id, 'employee', NULL, st.staff_id, 'sales_inr', st.target_inr, st.updated_at
         FROM staff_sales_targets st JOIN staff s ON s.id = st.staff_id
        WHERE st.month = $1 AND ${scopeSql(actor, "s.gym_id", params)}
     ) x ORDER BY "scopeType", "gymId" NULLS FIRST, "staffId", "measureKey"`,
    params,
  );
  const money = salaryAccess(actor);
  const inrKeys = money ? null : await inrMeasureKeys();
  res.json({ month, salaryAccess: money, targets: rows.map((t) => (inrKeys?.has(t.measureKey) ? { ...t, value: null } : t)) });
});

router.put("/hrms/targets", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await authorizeHrms(req, res, "hr.targets.manage");
  if (!actor) return;
  const body = targetsBodySchema.safeParse(req.body);
  if (!body.success) return badRequest(res, body.error);
  const { month, scopeType } = body.data;
  // Without salary access, rupee targets are neither changed nor cleared.
  const inrKeys = salaryAccess(actor) ? null : await inrMeasureKeys();
  const targets = body.data.targets.filter((t) => !inrKeys?.has(t.measureKey));
  let gymId: number | null = body.data.gymId;
  let staffId: number | null = null;
  if (scopeType === "branch") {
    // Corporate allocation of branch targets needs company-wide scope.
    if (!companyScope(actor)) {
      res.status(403).json({ error: "Branch targets need company-wide HR scope.", required: "hr.corporate.scope" });
      return;
    }
    const gym = await pool.query(`SELECT id FROM gyms WHERE id = $1`, [gymId]);
    if (!gym.rows[0]) return badRequest(res, "Branch not found.");
  } else {
    const staff = await loadScopedStaff(actor, body.data.staffId!);
    if (!staff) {
      res.status(404).json({ error: "Employee not found in your scope." });
      return;
    }
    staffId = staff.id;
    gymId = null;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const before = await client.query(
      `SELECT measure_key, target_value FROM hr_target_allocations
        WHERE month = $1 AND scope_type = $2 AND COALESCE(gym_id, 0) = $3 AND COALESCE(staff_id, 0) = $4
          AND NOT ($2 = 'employee' AND measure_key = 'sales_inr')
       UNION ALL
       SELECT 'sales_inr', target_inr FROM staff_sales_targets WHERE $2 = 'employee' AND staff_id = $4 AND month = $1`,
      [month, scopeType, gymId ?? 0, staffId ?? 0],
    );
    for (const t of targets) {
      if (t.value === null) {
        await client.query(
          `DELETE FROM hr_target_allocations WHERE month = $1 AND scope_type = $2
              AND COALESCE(gym_id, 0) = $3 AND COALESCE(staff_id, 0) = $4 AND measure_key = $5`,
          [month, scopeType, gymId ?? 0, staffId ?? 0, t.measureKey],
        );
      } else {
        await client.query(
          `INSERT INTO hr_target_allocations (month, scope_type, gym_id, staff_id, measure_key, target_value, updated_by_kind, updated_by_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (month, scope_type, COALESCE(gym_id, 0), COALESCE(staff_id, 0), measure_key)
           DO UPDATE SET target_value = EXCLUDED.target_value, updated_by_kind = EXCLUDED.updated_by_kind,
             updated_by_id = EXCLUDED.updated_by_id, updated_at = now()`,
          [month, scopeType, gymId, staffId, t.measureKey, t.value, actor.kind, actor.id],
        );
      }
      // An employee's "sales_inr" target is the same monthly sales target the
      // existing Sales incentive slabs read, so keep the two in step.
      if (scopeType === "employee" && t.measureKey === "sales_inr") {
        if (t.value === null) {
          await client.query(`DELETE FROM staff_sales_targets WHERE staff_id = $1 AND month = $2`, [staffId, month]);
        } else {
          await client.query(
            `INSERT INTO staff_sales_targets (staff_id, month, target_inr) VALUES ($1, $2, $3)
             ON CONFLICT (staff_id, month) DO UPDATE SET target_inr = EXCLUDED.target_inr, updated_at = now()`,
            [staffId, month, Math.round(t.value)],
          );
        }
      }
    }
    await client.query("COMMIT");
    await audit(actor, "targets.updated", scopeType === "branch" ? "branch_target" : "employee_target", (gymId ?? staffId)!, {
      month, before: before.rows, after: targets,
    });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  res.json({ ok: true });
});

// ── Sales + incentives (existing Incentives Lab slabs, unchanged) ────────────
async function salesForMonth(month: string): Promise<{ sales: Map<number, number>; targets: Map<number, number> }> {
  const { start, end } = istMonthWindow(month);
  await ensureMemberBillsTable();
  const [online, desk, targets] = await Promise.all([
    pool.query<{ staff_id: number; total: number }>(
      `SELECT COALESCE(incentive_staff_id, enrolled_by_staff_id) AS staff_id, sum(amount_inr)::float8 AS total FROM package_bookings
        WHERE status = 'paid' AND paid_at >= $1 AND paid_at < $2 AND COALESCE(incentive_staff_id, enrolled_by_staff_id) IS NOT NULL GROUP BY 1`,
      [start, end]),
    pool.query<{ staff_id: number; total: number }>(
      `SELECT created_by_staff_id AS staff_id, sum(paid_inr)::float8 AS total FROM member_bills
        WHERE created_by_staff_id IS NOT NULL AND paid_inr > 0 AND created_at >= $1 AND created_at < $2 GROUP BY 1`,
      [start, end]),
    pool.query<{ staff_id: number; target_inr: number }>(`SELECT staff_id, target_inr FROM staff_sales_targets WHERE month = $1`, [month]),
  ]);
  const sales = new Map<number, number>();
  for (const r of [...online.rows, ...desk.rows]) sales.set(r.staff_id, (sales.get(r.staff_id) ?? 0) + Number(r.total || 0));
  return { sales, targets: new Map(targets.rows.map((r) => [r.staff_id, r.target_inr])) };
}

async function incentiveRows(actor: HrActor, month: string) {
  const params: unknown[] = [];
  const [{ rows: staff }, { sales, targets }, structure, approvals] = await Promise.all([
    pool.query<{ id: number; name: string; gym_id: number | null; gym_name: string }>(
      `SELECT s.id, s.name, s.gym_id, COALESCE(g.name, 'Corporate') AS gym_name FROM staff s
         LEFT JOIN gyms g ON g.id = s.gym_id
        WHERE s.is_active AND s.archived_at IS NULL AND ${scopeSql(actor, "s.gym_id", params)} ORDER BY s.name`,
      params),
    salesForMonth(month),
    getIncentiveStructure(),
    pool.query(`SELECT staff_id, status, amount_inr, note, decided_at, decided_by_kind, decided_by_id
                  FROM hr_incentive_approvals WHERE month = $1`, [month]),
  ]);
  const decided = new Map(approvals.rows.map((r) => [r.staff_id as number, r]));
  return staff.flatMap((s) => {
    const targetInr = targets.get(s.id) ?? null;
    const salesInr = Math.round(sales.get(s.id) ?? 0);
    const breakdown = calculateSlabIncentive({ targetInr, salesInr, structure });
    if (!breakdown && !decided.has(s.id)) return [];
    const d = decided.get(s.id);
    return [{
      staffId: s.id,
      name: s.name,
      gymId: s.gym_id,
      gymName: s.gym_name,
      month,
      salesInr,
      targetInr,
      achievementPct: breakdown?.achievementPct ?? null,
      slab: breakdown?.slab ?? null,
      calculatedInr: breakdown?.totalIncentiveInr ?? null,
      breakdown,
      status: (d?.status as string | undefined) ?? "pending",
      approvedAmountInr: d ? Number(d.amount_inr) : null,
      decisionNote: (d?.note as string | undefined) ?? "",
      decidedAt: d?.decided_at ?? null,
    }];
  });
}

router.get("/hrms/incentives", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await authorizeHrms(req, res, ["hr.incentives.view", "hr.incentives.approve"]);
  if (!actor) return;
  const month = monthFromQuery(req);
  if (!month) return badRequest(res, "Use a YYYY-MM month.");
  const money = salaryAccess(actor);
  const rows = await incentiveRows(actor, month);
  res.json({ month, salaryAccess: money, rows: rows.map((r) => redactMoney(r, money)) });
});

router.post("/hrms/incentives/:staffId/decision", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await authorizeHrms(req, res, "hr.incentives.approve");
  if (!actor) return;
  const staffId = Number(req.params.staffId);
  const body = incentiveDecisionBodySchema.safeParse(req.body);
  if (!Number.isInteger(staffId) || !body.success) return badRequest(res, body.error ?? "Invalid employee.");
  if (actor.kind === "staff" && actor.id === staffId) {
    res.status(403).json({ error: "You can't approve your own incentive." });
    return;
  }
  const staff = await loadScopedStaff(actor, staffId);
  if (!staff) {
    res.status(404).json({ error: "Employee not found in your scope." });
    return;
  }
  // Recalculate server-side at decision time; the approval snapshots the figures.
  const row = (await incentiveRows(actor, body.data.month)).find((r) => r.staffId === staffId);
  if (!row?.breakdown) return badRequest(res, "No calculated incentive for this month (a sales target is needed).");
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO hr_incentive_approvals (staff_id, gym_id, month, sales_inr, target_inr, slab, amount_inr, breakdown, status, note, decided_by_kind, decided_by_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12)
     ON CONFLICT (staff_id, month) DO UPDATE SET sales_inr = EXCLUDED.sales_inr, target_inr = EXCLUDED.target_inr,
       slab = EXCLUDED.slab, amount_inr = EXCLUDED.amount_inr, breakdown = EXCLUDED.breakdown, status = EXCLUDED.status,
       note = EXCLUDED.note, decided_by_kind = EXCLUDED.decided_by_kind, decided_by_id = EXCLUDED.decided_by_id, decided_at = now()
     RETURNING id`,
    [staffId, staff.gym_id, body.data.month, row.salesInr, row.targetInr, row.slab, row.breakdown.totalIncentiveInr,
      JSON.stringify(row.breakdown), body.data.decision, body.data.note, actor.kind, actor.id],
  );
  await audit(actor, `incentive.${body.data.decision}`, "incentive", rows[0]!.id, {
    staffId, month: body.data.month, previousStatus: row.status, amountInr: row.breakdown.totalIncentiveInr, note: body.data.note,
  });
  res.json({ ok: true });
});

// ── Appraisals ──────────────────────────────────────────────────────────────
async function attendanceDays(month: string, staffIds: number[]): Promise<Map<number, number>> {
  if (!staffIds.length) return new Map();
  const { start, end } = istMonthWindow(month);
  // Read-only over the existing biometric punches; historical identity is never rewritten.
  const { rows } = await pool.query<{ staff_id: number; days: number }>(
    `SELECT staff_id, count(DISTINCT (occurred_at AT TIME ZONE 'Asia/Kolkata')::date)::int AS days
       FROM biometric_staff_events WHERE staff_id = ANY($1::int[]) AND occurred_at >= $2 AND occurred_at < $3
      GROUP BY staff_id`,
    [staffIds, start, end],
  );
  return new Map(rows.map((r) => [r.staff_id, r.days]));
}

router.get("/hrms/appraisals", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await authorizeHrms(req, res, ["hr.appraisals.view", "hr.appraisals.manage"]);
  if (!actor) return;
  const month = monthFromQuery(req);
  if (!month) return badRequest(res, "Use a YYYY-MM month.");
  const params: unknown[] = [month];
  const scope = scopeSql(actor, "s.gym_id", params);
  const [{ rows: staff }, templates, { rows: targetRows }, { sales }] = await Promise.all([
    pool.query(
      `SELECT s.id, s.name, s.gym_id, COALESCE(g.name, 'Corporate') AS gym_name, p.scorecard_role,
              a.id AS appraisal_id, a.results, a.overall_score, a.manager_comment, a.status, a.updated_at,
              (SELECT count(*)::int FROM hr_daily_reports r WHERE r.staff_id = s.id AND to_char(r.report_date, 'YYYY-MM') = $1) AS daily_reports
         FROM staff s LEFT JOIN gyms g ON g.id = s.gym_id
         LEFT JOIN hr_employee_profiles p ON p.staff_id = s.id
         LEFT JOIN hr_appraisals a ON a.staff_id = s.id AND a.month = $1
        WHERE s.is_active AND s.archived_at IS NULL AND ${scope}
        ORDER BY s.gym_id NULLS FIRST, s.name`,
      params),
    loadTemplates(),
    pool.query<{ staff_id: number; measure_key: string; target_value: number }>(
      `SELECT staff_id, measure_key, target_value FROM hr_target_allocations
        WHERE month = $1 AND scope_type = 'employee' AND measure_key <> 'sales_inr'
       UNION ALL SELECT staff_id, 'sales_inr', target_inr FROM staff_sales_targets WHERE month = $1`, [month]),
    salesForMonth(month),
  ]);
  const days = await attendanceDays(month, staff.map((s) => s.id as number));
  const money = salaryAccess(actor);
  const empTargets = new Map<number, Record<string, number>>();
  for (const t of targetRows) {
    const m = empTargets.get(t.staff_id) ?? {};
    m[t.measure_key] = Number(t.target_value);
    empTargets.set(t.staff_id, m);
  }
  res.json({
    month,
    rows: staff.map((s) => {
      const role = s.scorecard_role as string | null;
      const measures = role ? templates.get(role) ?? [] : [];
      const saved = Array.isArray(s.results) ? (s.results as { key: string; achieved: number | null }[]) : [];
      const achievements = Object.fromEntries(saved.map((r) => [r.key, r.achieved]));
      const scored = scoreAppraisal(measures, empTargets.get(s.id) ?? {}, achievements);
      const results = scored.results.map((r) => (r.unit === "inr" && !money ? { ...r, target: null, achieved: null } : r));
      return {
        staffId: s.id,
        name: s.name,
        gymId: s.gym_id,
        gymName: s.gym_name,
        scorecardRole: role,
        roleLabel: role ? roleLabel.get(role) ?? role : null,
        appraisalId: s.appraisal_id ?? null,
        status: s.status ?? "not_started",
        managerComment: s.manager_comment ?? "",
        updatedAt: s.updated_at ?? null,
        overallScore: s.appraisal_id ? s.overall_score : scored.overallScore,
        results,
        attendanceDays: days.get(s.id) ?? 0,
        dailyReports: s.daily_reports ?? 0,
        systemSalesInr: money ? Math.round(sales.get(s.id) ?? 0) : null,
      };
    }),
  });
});

router.put("/hrms/appraisals", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await authorizeHrms(req, res, "hr.appraisals.manage");
  if (!actor) return;
  const body = appraisalBodySchema.safeParse(req.body);
  if (!body.success) return badRequest(res, body.error);
  const { staffId, month, achievements, managerComment, status } = body.data;
  if (actor.kind === "staff" && actor.id === staffId) {
    res.status(403).json({ error: "You can't appraise yourself." });
    return;
  }
  const staff = await loadScopedStaff(actor, staffId);
  if (!staff) {
    res.status(404).json({ error: "Employee not found in your scope." });
    return;
  }
  if (!staff.scorecard_role) return badRequest(res, "Assign a scorecard role to this employee first.");
  const existing = await pool.query(`SELECT id, status, results, overall_score, manager_comment FROM hr_appraisals WHERE staff_id = $1 AND month = $2`, [staffId, month]);
  if (existing.rows[0]?.status === "finalized" && actor.kind !== "admin") {
    res.status(409).json({ error: "This appraisal is finalised. Only an admin can change it." });
    return;
  }
  const templates = await loadTemplates();
  const measures = templates.get(staff.scorecard_role) ?? [];
  const { rows: tRows } = await pool.query<{ measure_key: string; target_value: number }>(
    `SELECT measure_key, target_value FROM hr_target_allocations
      WHERE month = $1 AND scope_type = 'employee' AND staff_id = $2 AND measure_key <> 'sales_inr'
     UNION ALL SELECT 'sales_inr', target_inr FROM staff_sales_targets WHERE month = $1 AND staff_id = $2`,
    [month, staffId],
  );
  const targets = Object.fromEntries(tRows.map((r) => [r.measure_key, Number(r.target_value)]));
  // Money measures stay as previously saved when the editor can't see amounts.
  const money = salaryAccess(actor);
  const prev = new Map((Array.isArray(existing.rows[0]?.results) ? existing.rows[0].results : []).map((r: { key: string; achieved: number | null }) => [r.key, r.achieved]));
  const merged: Record<string, number | null> = {};
  for (const m of measures) merged[m.key] = m.unit === "inr" && !money ? (prev.get(m.key) as number | null) ?? null : achievements[m.key] ?? null;
  const scored = scoreAppraisal(measures, targets, merged);
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO hr_appraisals (staff_id, gym_id, month, scorecard_role, results, overall_score, manager_comment, status, updated_by_kind, updated_by_id)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10)
     ON CONFLICT (staff_id, month) DO UPDATE SET gym_id = EXCLUDED.gym_id, scorecard_role = EXCLUDED.scorecard_role,
       results = EXCLUDED.results, overall_score = EXCLUDED.overall_score, manager_comment = EXCLUDED.manager_comment,
       status = EXCLUDED.status, updated_by_kind = EXCLUDED.updated_by_kind, updated_by_id = EXCLUDED.updated_by_id, updated_at = now()
     RETURNING id`,
    [staffId, staff.gym_id, month, staff.scorecard_role, JSON.stringify(scored.results), scored.overallScore,
      managerComment, status, actor.kind, actor.id],
  );
  await audit(actor, `appraisal.${status}`, "appraisal", rows[0]!.id, {
    staffId, month, previousStatus: existing.rows[0]?.status ?? null,
    previousScore: existing.rows[0]?.overall_score ?? null, overallScore: scored.overallScore, managerComment,
  });
  res.json({ ok: true, id: rows[0]!.id, overallScore: scored.overallScore });
});

router.get("/hrms/appraisals/mine", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await requireSignedInStaff(req, res);
  if (!actor) return;
  const { rows } = await pool.query(
    `SELECT id, month, scorecard_role AS "scorecardRole", results, overall_score AS "overallScore",
            manager_comment AS "managerComment", status, updated_at AS "updatedAt"
       FROM hr_appraisals WHERE staff_id = $1 AND status = 'finalized' ORDER BY month DESC LIMIT 24`,
    [actor.id],
  );
  res.json(rows);
});

// ── Audit history ───────────────────────────────────────────────────────────
const AUDIT_ENTITIES: Record<string, string[]> = {
  appraisal: ["hr.appraisals.view", "hr.appraisals.manage"],
  incentive: ["hr.incentives.view", "hr.incentives.approve"],
  scorecard: ["hr.scorecards.view", "hr.scorecards.manage"],
  employee: ["hr.employees.view", "hr.scorecards.manage"],
  employee_target: ["hr.targets.manage"],
  branch_target: ["hr.targets.manage"],
  daily_report: ["hr.daily_reports.review"],
};

/** Branch of the audited record, or undefined when the record does not exist. Scorecards are company-wide. */
async function auditEntityGym(entityType: string, entityId: number): Promise<number | null | undefined | "global"> {
  const one = async (sql: string) => {
    const { rows } = await pool.query<{ gym_id: number | null }>(sql, [entityId]);
    return rows[0] ? rows[0].gym_id : undefined;
  };
  switch (entityType) {
    case "scorecard": return "global";
    case "appraisal": return one(`SELECT s.gym_id FROM hr_appraisals a JOIN staff s ON s.id = a.staff_id WHERE a.id = $1`);
    case "incentive": return one(`SELECT s.gym_id FROM hr_incentive_approvals a JOIN staff s ON s.id = a.staff_id WHERE a.id = $1`);
    case "employee":
    case "employee_target": return one(`SELECT gym_id FROM staff WHERE id = $1`);
    case "branch_target": return one(`SELECT id AS gym_id FROM gyms WHERE id = $1`);
    case "daily_report": return one(`SELECT s.gym_id FROM hr_daily_reports r JOIN staff s ON s.id = r.staff_id WHERE r.id = $1`);
    default: return undefined;
  }
}

router.get("/hrms/performance/audit", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const entityType = String(req.query.entityType ?? "");
  const entityId = Number(req.query.entityId);
  const permission = AUDIT_ENTITIES[entityType];
  if (!permission || !Number.isInteger(entityId)) return badRequest(res, "Choose a valid record.");
  const actor = await authorizeHrms(req, res, permission);
  if (!actor) return;
  const gym = await auditEntityGym(entityType, entityId);
  const inScope = gym === "global" || (gym !== undefined && (companyScope(actor) || (gym !== null && gym === actor.gymId)));
  if (!inScope) {
    res.status(404).json({ error: "Record not found in your scope." });
    return;
  }
  const { rows } = await pool.query(
    `SELECT l.id, l.action, l.detail, l.created_at AS "createdAt", l.actor_kind AS "actorKind",
            CASE WHEN l.actor_kind = 'admin' THEN 'Admin' ELSE COALESCE(s.name, 'Staff') END AS "actorName"
       FROM hrms_audit_logs l LEFT JOIN staff s ON l.actor_kind = 'staff' AND s.id = l.actor_id
      WHERE l.entity_type = $1 AND l.entity_id = $2 ORDER BY l.created_at DESC LIMIT 100`,
    [entityType, entityId],
  );
  const money = salaryAccess(actor);
  const inrKeys = money ? null : await inrMeasureKeys();
  res.json(rows.map((r) => ({ ...r, detail: inrKeys ? deepRedactMoney(r.detail ?? {}, inrKeys) : r.detail })));
});

// ── CEO people-performance overview ─────────────────────────────────────────
router.get("/hrms/performance-overview", async (req, res): Promise<void> => {
  await ensurePerformanceTables();
  const actor = await authorizeHrms(req, res, "hr.executive.view");
  if (!actor) return;
  const month = monthFromQuery(req);
  if (!month) return badRequest(res, "Use a YYYY-MM month.");
  const { start, end } = istMonthWindow(month);
  const params: unknown[] = [month, start, end];
  const scope = scopeSql(actor, "s.gym_id", params);
  const { rows } = await pool.query(
    `SELECT s.gym_id AS "gymId", COALESCE(g.name, 'Corporate') AS "gymName",
            count(*)::int AS headcount,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM biometric_staff_events e WHERE e.staff_id = s.id AND e.occurred_at >= $2 AND e.occurred_at < $3))::int AS "attendedStaff",
            (SELECT count(*)::int FROM hr_daily_reports r JOIN staff s2 ON s2.id = r.staff_id
               WHERE s2.gym_id IS NOT DISTINCT FROM s.gym_id AND to_char(r.report_date, 'YYYY-MM') = $1) AS "dailyReports",
            (SELECT count(*)::int FROM hr_daily_reports r JOIN staff s2 ON s2.id = r.staff_id
               WHERE s2.gym_id IS NOT DISTINCT FROM s.gym_id AND r.status = 'submitted') AS "reportsAwaitingReview",
            count(a.id)::int AS appraisals,
            count(a.id) FILTER (WHERE a.status = 'finalized')::int AS "finalizedAppraisals",
            round(avg(a.overall_score)::numeric, 1)::float8 AS "avgScore",
            count(ia.id) FILTER (WHERE ia.status = 'approved')::int AS "incentivesApproved",
            COALESCE(sum(ia.amount_inr) FILTER (WHERE ia.status = 'approved'), 0)::int AS "approvedIncentiveInr"
       FROM staff s LEFT JOIN gyms g ON g.id = s.gym_id
       LEFT JOIN hr_appraisals a ON a.staff_id = s.id AND a.month = $1
       LEFT JOIN hr_incentive_approvals ia ON ia.staff_id = s.id AND ia.month = $1
      WHERE s.is_active AND s.archived_at IS NULL AND ${scope}
      GROUP BY s.gym_id, g.name ORDER BY s.gym_id NULLS FIRST`,
    params,
  );
  const [{ sales, targets }, branchTargets] = await Promise.all([
    salesForMonth(month),
    pool.query<{ gym_id: number; target_value: number }>(
      `SELECT gym_id, target_value FROM hr_target_allocations WHERE month = $1 AND scope_type = 'branch' AND measure_key = 'sales_inr'`, [month]),
  ]);
  const staffParams: unknown[] = [];
  const { rows: staffRows } = await pool.query<{ id: number; gym_id: number | null }>(
    `SELECT id, gym_id FROM staff s WHERE s.is_active AND s.archived_at IS NULL AND ${scopeSql(actor, "s.gym_id", staffParams)}`, staffParams);
  const bt = new Map(branchTargets.rows.map((r) => [r.gym_id, Number(r.target_value)]));
  const money = salaryAccess(actor);
  const branches = rows.map((b) => {
    const members = staffRows.filter((s) => s.gym_id === b.gymId);
    const salesInr = Math.round(members.reduce((t, s) => t + (sales.get(s.id) ?? 0), 0));
    const staffTargetInr = members.reduce((t, s) => t + (targets.get(s.id) ?? 0), 0);
    return redactMoney({
      ...b,
      salesInr,
      branchTargetInr: b.gymId === null ? null : bt.get(b.gymId) ?? null,
      staffTargetInr,
    }, money);
  });
  const total = (key: string) => branches.reduce((t, b) => t + Number((b as Record<string, unknown>)[key] ?? 0), 0);
  res.json({
    month,
    salaryAccess: money,
    totals: {
      headcount: total("headcount"),
      attendedStaff: total("attendedStaff"),
      dailyReports: total("dailyReports"),
      reportsAwaitingReview: total("reportsAwaitingReview"),
      appraisals: total("appraisals"),
      finalizedAppraisals: total("finalizedAppraisals"),
      salesInr: money ? total("salesInr") : null,
      approvedIncentiveInr: money ? total("approvedIncentiveInr") : null,
    },
    branches,
  });
});

export default router;
