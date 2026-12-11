import { Router, type Request, type Response } from "express";
import { ensureKioskTables } from "../lib/kioskStore";
import { desc, eq } from "drizzle-orm";
import {
  adminsTable,
  db,
  gymsTable,
  staffLeaveRequestsTable,
  staffTable,
  pool,
} from "@workspace/db";
import {
  CreateHrmsCandidateBody,
  CreateHrmsRecordBody,
  CreateHrmsSelfServiceRequestBody,
  DecideHrmsCandidateStageBody,
  DecideHrmsCandidateStageParams,
  GetHrmsDashboardResponse,
  GetHrmsSelfResponse,
  ListHrmsAttendanceQueryParams,
  ListHrmsAttendanceResponse,
  ListHrmsCandidatesResponse,
  ListHrmsEmployeesResponse,
  ListHrmsLeavesResponse,
  ListHrmsOnboardingStaffParams,
  ListHrmsOnboardingStaffResponse,
  ListHrmsRecordsQueryParams,
  ListHrmsRecordsResponse,
  ListHrmsSelfServiceRequestsResponse,
  OnboardHrmsCandidateBody,
  OnboardHrmsCandidateParams,
  OnboardHrmsCandidateResponse,
  ReleaseHrmsCandidateOfferBody,
  ReleaseHrmsCandidateOfferParams,
  ReleaseHrmsCandidateOfferResponse,
  ReviewHrmsLeaveBody,
  ReviewHrmsLeaveParams,
  ReviewHrmsLeaveResponse,
  UpdateHrmsEmployeeProfileBody,
  UpdateHrmsEmployeeProfileParams,
  UpdateHrmsEmployeeProfileResponse,
  UpdateHrmsRecordBody,
  UpdateHrmsRecordParams,
  UpdateHrmsRecordResponse,
} from "@workspace/api-zod";
import { hasStaffPermission, loadStaffOrUnauthorized } from "../lib/staffAuth";
import {
  canReleaseCandidateOffer,
  candidateDecisionPermission,
  evaluateCandidateDecision,
  normalizePhoneForIdentityMatch,
  type CandidateStateForDecision,
} from "../lib/hrmsPolicy";

const router = Router();
const INTERVIEW_LOCATION = "Corporate Office";
const MODULES = [
  "onboarding",
  "shifts",
  "payroll",
  "salary",
  "performance",
  "probation",
  "training",
  "grievance",
  "exit",
  "self_service",
] as const;
type HrmsModule = (typeof MODULES)[number];
export type HrActor = {
  kind: "admin" | "staff";
  id: number;
  gymId: number | null;
  permissions: string[];
};

let ensured: Promise<void> | null = null;
export function ensureHrmsTables(): Promise<void> {
  ensured ??= (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS hr_employee_profiles (
        staff_id integer PRIMARY KEY,
        department text NOT NULL DEFAULT '',
        designation text NOT NULL DEFAULT '',
        employment_type text NOT NULL DEFAULT 'full_time',
        date_of_birth date,
        address text NOT NULL DEFAULT '',
        emergency_contact_name text NOT NULL DEFAULT '',
        emergency_contact_phone text NOT NULL DEFAULT '',
        joining_date date,
        probation_end_date date,
        notes text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS hr_candidates (
        id serial PRIMARY KEY,
        name text NOT NULL,
        email text NOT NULL DEFAULT '',
        phone text NOT NULL,
        position text NOT NULL,
        branch_id integer,
        source text NOT NULL DEFAULT '',
        stage text NOT NULL DEFAULT 'hr_screening'
          CHECK (stage IN ('hr_screening', 'department', 'coo', 'md', 'selected', 'rejected', 'offer_released', 'onboarding')),
        hr_decision text NOT NULL DEFAULT 'pending' CHECK (hr_decision IN ('pending', 'approved', 'rejected')),
        department_decision text NOT NULL DEFAULT 'pending' CHECK (department_decision IN ('pending', 'approved', 'rejected')),
        coo_decision text NOT NULL DEFAULT 'pending' CHECK (coo_decision IN ('pending', 'approved', 'rejected')),
        md_decision text NOT NULL DEFAULT 'pending' CHECK (md_decision IN ('pending', 'selected', 'rejected')),
        cfo_budget_decision text NOT NULL DEFAULT 'pending' CHECK (cfo_budget_decision IN ('pending', 'approved', 'rejected')),
        hr_note text NOT NULL DEFAULT '',
        department_note text NOT NULL DEFAULT '',
        coo_note text NOT NULL DEFAULT '',
        md_note text NOT NULL DEFAULT '',
        cfo_budget_note text NOT NULL DEFAULT '',
        department_interview_at timestamptz,
        coo_interview_at timestamptz,
        md_interview_at timestamptz,
        interview_location text NOT NULL DEFAULT 'Corporate Office',
        linked_staff_id integer,
        expected_salary integer,
        offer_status text NOT NULL DEFAULT 'not_ready' CHECK (offer_status IN ('not_ready', 'released')),
        offered_salary integer,
        created_by_kind text NOT NULL,
        created_by_id integer NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS hr_candidates_branch_created_idx
        ON hr_candidates(branch_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS hr_candidates_stage_idx
        ON hr_candidates(stage, cfo_budget_decision);
      CREATE UNIQUE INDEX IF NOT EXISTS hr_candidates_linked_staff_unique
        ON hr_candidates(linked_staff_id) WHERE linked_staff_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS hr_workforce_records (
        id serial PRIMARY KEY,
        module text NOT NULL CHECK (module IN ('onboarding', 'shifts', 'payroll', 'salary', 'performance', 'probation', 'training', 'grievance', 'exit', 'self_service')),
        employee_id integer NOT NULL,
        branch_id integer,
        title text NOT NULL,
        description text NOT NULL DEFAULT '',
        status text NOT NULL DEFAULT 'open',
        entry_date date,
        amount integer,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_by_kind text NOT NULL,
        created_by_id integer NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS hr_workforce_records_module_branch_idx
        ON hr_workforce_records(module, branch_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS hr_workforce_records_employee_idx
        ON hr_workforce_records(employee_id, module, created_at DESC);

      CREATE TABLE IF NOT EXISTS hrms_audit_logs (
        id bigserial PRIMARY KEY,
        actor_kind text NOT NULL,
        actor_id integer NOT NULL,
        action text NOT NULL,
        entity_type text NOT NULL,
        entity_id integer NOT NULL,
        detail jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS hrms_audit_entity_idx
        ON hrms_audit_logs(entity_type, entity_id, created_at DESC);

      ALTER TABLE staff_leave_requests
        ADD COLUMN IF NOT EXISTS reviewed_by_staff_id integer;
    `);
  })().catch((error) => {
    ensured = null;
    throw error;
  });
  return ensured;
}

export async function authorizeHrms(
  req: Request,
  res: Response,
  permission: string | readonly string[],
): Promise<HrActor | null> {
  if (req.session.adminId) {
    const [admin] = await db
      .select({ role: adminsTable.role })
      .from(adminsTable)
      .where(eq(adminsTable.id, req.session.adminId))
      .limit(1);
    if (!admin || (admin.role !== "admin" && admin.role !== "superadmin")) {
      res.status(401).json({ error: "Admin session is no longer valid." });
      return null;
    }
    return { kind: "admin", id: req.session.adminId, gymId: null, permissions: [] };
  }
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return null;
  const anyOf = typeof permission === "string" ? [permission] : permission;
  if (!anyOf.some((key) => hasStaffPermission(staff.permissions, key))) {
    res.status(403).json({ error: "Permission denied", required: permission });
    return null;
  }
  return {
    kind: "staff",
    id: staff.id,
    gymId: staff.gymId,
    permissions: staff.permissions,
  };
}

export async function requireSignedInStaff(req: Request, res: Response): Promise<HrActor | null> {
  // The browser can hold an admin and a staff sign-in at the same time; the
  // staff sign-in owns the personal HR profile, so only reject admin-only sessions.
  if (req.session.adminId && !req.session.staffId) {
    res.status(403).json({ error: "This action is available to signed-in staff only." });
    return null;
  }
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return null;
  return { kind: "staff", id: staff.id, gymId: staff.gymId, permissions: staff.permissions };
}

export function salaryAccess(actor: HrActor): boolean {
  return actor.kind === "admin" || hasStaffPermission(actor.permissions, "hr.salary.view");
}

/** Admin, or staff explicitly granted company-wide (corporate) HR scope. */
export function companyScope(actor: HrActor): boolean {
  return actor.kind === "admin" || hasStaffPermission(actor.permissions, "hr.corporate.scope");
}

function scopedGymId(actor: HrActor): number {
  return actor.gymId ?? -1;
}

function permissionForModule(module: HrmsModule, action: "view" | "manage"): string {
  if (module === "salary") return `hr.salary.${action}`;
  return `hr.${module}.${action}`;
}

function safeMetadata(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function redactSensitive(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSensitive);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !/(salary|compensation|incentive|payroll|amount)/i.test(key))
      .map(([key, entry]) => [key, redactSensitive(entry)]),
  );
}

function recordMetadataForClient(module: HrmsModule, value: unknown, actor: HrActor): Record<string, unknown> {
  if (salaryAccess(actor)) return safeMetadata(value);
  if (module === "payroll" || module === "salary") return {};
  return redactSensitive(value) as Record<string, unknown>;
}

export async function audit(
  actor: HrActor,
  action: string,
  entityType: string,
  entityId: number,
  detail: Record<string, unknown> = {},
): Promise<void> {
  await pool.query(
    `INSERT INTO hrms_audit_logs (actor_kind, actor_id, action, entity_type, entity_id, detail)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [actor.kind, actor.id, action, entityType, entityId, JSON.stringify(detail)],
  );
}

export async function notifyStaff(
  staffId: number,
  title: string,
  body: string,
  link: string,
  batchId: string,
): Promise<void> {
  await pool.query(
    `INSERT INTO notifications (recipient_type, recipient_id, title, body, link, batch_id)
     VALUES ('staff', $1, $2, $3, $4, $5)`,
    [staffId, title, body, link, batchId],
  );
}

export async function notifyHrStaff(
  gymId: number | null,
  permission: string,
  title: string,
  body: string,
  link: string,
  batchId: string,
): Promise<void> {
  if (gymId === null) return;
  const { rows } = await pool.query<{ id: number }>(
    `SELECT id FROM staff
     WHERE gym_id = $1 AND is_active = true AND archived_at IS NULL
       AND $2 = ANY(permissions)`,
    [gymId, permission],
  );
  if (!rows.length) return;
  await pool.query(
    `INSERT INTO notifications (recipient_type, recipient_id, title, body, link, batch_id)
     SELECT 'staff', recipient_id, $2, $3, $4, $5
     FROM unnest($1::integer[]) AS recipient_id`,
    [rows.map((row) => row.id), title, body, link, batchId],
  );
}

async function selectEmployee(employeeId: number, actor: HrActor, self = false) {
  const { rows } = await pool.query(
    `SELECT s.id AS "staffId", s.name, s.email, s.employee_code AS "employeeCode",
            s.staff_category AS "staffCategory", s.gym_id AS "gymId", g.name AS "gymName",
            (s.is_active AND s.archived_at IS NULL) AS "isActive",
            COALESCE(p.department, '') AS department,
            COALESCE(p.designation, '') AS designation,
            COALESCE(p.employment_type, 'full_time') AS "employmentType",
            p.date_of_birth AS "dateOfBirth",
            COALESCE(p.address, '') AS address,
            COALESCE(p.emergency_contact_name, '') AS "emergencyContactName",
            COALESCE(p.emergency_contact_phone, '') AS "emergencyContactPhone",
            p.joining_date AS "joiningDate",
            p.probation_end_date AS "probationEndDate",
            COALESCE(p.notes, '') AS notes
     FROM staff s
     LEFT JOIN gyms g ON g.id = s.gym_id
     LEFT JOIN hr_employee_profiles p ON p.staff_id = s.id
     WHERE s.id = $1 AND ($2::boolean OR s.gym_id = $3)
     LIMIT 1`,
    [employeeId, companyScope(actor) || (self && employeeId === actor.id), scopedGymId(actor)],
  );
  return rows[0] as Record<string, unknown> | undefined;
}

function candidateForClient(row: Record<string, unknown>, actor: HrActor) {
  const showSalary = salaryAccess(actor);
  return {
    ...row,
    expectedSalary: showSalary ? row.expectedSalary : null,
    offeredSalary: showSalary ? row.offeredSalary : null,
    interviewLocation: INTERVIEW_LOCATION,
  };
}

function moduleFromQuery(value: unknown): HrmsModule | null {
  return typeof value === "string" && MODULES.includes(value as HrmsModule)
    ? value as HrmsModule
    : null;
}

function parseDateQuery(value: unknown): Date | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

router.get("/hrms/dashboard", async (req, res): Promise<void> => {
  await Promise.all([ensureHrmsTables(), ensureKioskTables()]);
  const actor = await authorizeHrms(req, res, "hr.dashboard");
  if (!actor) return;
  const isAdmin = actor.kind === "admin";
  const wide = companyScope(actor);
  const gymId = scopedGymId(actor);
  const canEmployee = isAdmin || hasStaffPermission(actor.permissions, "hr.employees.view");
  const canRecruitment = isAdmin || hasStaffPermission(actor.permissions, "hr.recruitment.view");
  const canLeaves = isAdmin || hasStaffPermission(actor.permissions, "hr.leave.manage");
  const canAttendance = isAdmin || hasStaffPermission(actor.permissions, "hr.attendance.view");
  const canGrievances = isAdmin || hasStaffPermission(actor.permissions, "hr.grievance.view");
  const [{ rows: employeeRows }, { rows: candidateRows }, { rows: leaveRows }, { rows: attendanceRows }, { rows: grievanceRows }, branches] =
    await Promise.all([
      pool.query<{ total: number; active: number }>(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE s.is_active AND s.archived_at IS NULL)::int AS active
         FROM staff s WHERE ($1::boolean OR s.gym_id = $2)`,
        [wide, gymId],
      ),
      pool.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM hr_candidates c WHERE ($1::boolean OR c.branch_id = $2)`,
        [isAdmin, gymId],
      ),
      pool.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM staff_leave_requests l
         WHERE l.status = 'pending' AND ($1::boolean OR l.gym_id = $2)`,
        [isAdmin, gymId],
      ),
      pool.query<{ total: number }>(
        `SELECT count(DISTINCT staff_id)::int AS total FROM (
           SELECT e.staff_id FROM biometric_staff_events e JOIN staff s ON s.id = e.staff_id
           WHERE e.occurred_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'
             AND ($1::boolean OR e.gym_id = $2)
           UNION ALL
           SELECT k.staff_id FROM kiosk_staff_attendance k
           WHERE k.checked_in_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'
             AND ($1::boolean OR k.gym_id = $2)
         ) present`,
        [wide, gymId],
      ),
      pool.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM hr_workforce_records r
         WHERE r.module = 'grievance' AND r.status NOT IN ('resolved', 'closed')
           AND ($1::boolean OR r.branch_id = $2)`,
        [isAdmin, gymId],
      ),
      wide
        ? db.select({ id: gymsTable.id, name: gymsTable.name }).from(gymsTable).orderBy(gymsTable.name)
        : actor.gymId
          ? db.select({ id: gymsTable.id, name: gymsTable.name }).from(gymsTable).where(eq(gymsTable.id, actor.gymId))
          : Promise.resolve([]),
    ]);
  const permissions = isAdmin ? ["admin"] : actor.permissions.filter((permission) => permission.startsWith("hr."));
  const pendingApprovals = canRecruitment
    ? candidateRows.length
      ? (await pool.query<{ total: number }>(
          `SELECT count(*)::int AS total FROM hr_candidates c
           WHERE ($1::boolean OR c.branch_id = $2)
           AND (
             (c.stage = 'hr_screening' AND c.hr_decision = 'pending')
             OR (c.stage = 'department' AND c.department_decision = 'pending')
             OR (c.stage = 'coo' AND c.coo_decision = 'pending')
             OR (c.stage = 'md' AND c.md_decision = 'pending')
             OR (c.stage IN ('md', 'selected') AND c.coo_decision = 'approved'
               AND c.cfo_budget_decision = 'pending')
           )`,
          [isAdmin, gymId],
        )).rows[0]?.total ?? 0
      : 0
    : 0;
  const response = GetHrmsDashboardResponse.parse({
    employeeCount: canEmployee ? employeeRows[0]?.total ?? 0 : 0,
    activeEmployees: canEmployee ? employeeRows[0]?.active ?? 0 : 0,
    candidateCount: canRecruitment ? candidateRows[0]?.total ?? 0 : 0,
    pendingLeaves: canLeaves ? leaveRows[0]?.total ?? 0 : 0,
    pendingApprovals,
    attendanceToday: canAttendance ? attendanceRows[0]?.total ?? 0 : 0,
    openGrievances: canGrievances ? grievanceRows[0]?.total ?? 0 : 0,
    permissions,
    salaryAccess: salaryAccess(actor),
    branches,
  });
  res.json(response);
});

// One-call summary for the mobile HR Manager home. Same scope and redaction rules as the web workspace.
router.get("/hrms/mobile-home", async (req, res): Promise<void> => {
  await Promise.all([ensureHrmsTables(), ensureKioskTables()]);
  const actor = await authorizeHrms(req, res, "hr.dashboard");
  if (!actor) return;
  const isAdmin = actor.kind === "admin";
  const can = (key: string) => isAdmin || hasStaffPermission(actor.permissions, key);
  const wide = companyScope(actor);
  const gymId = scopedGymId(actor);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const month = today.slice(0, 7);
  const presentSql = (day: string) => pool.query<{ total: number }>(
    `SELECT count(DISTINCT x.staff_id)::int AS total FROM (
       SELECT e.staff_id FROM biometric_staff_events e
       WHERE e.occurred_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND e.occurred_at < (($1::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND ($2::boolean OR e.gym_id = $3)
       UNION ALL
       SELECT k.staff_id FROM kiosk_staff_attendance k
       WHERE k.checked_in_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND k.checked_in_at < (($1::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND ($2::boolean OR k.gym_id = $3)
     ) x JOIN staff s ON s.id = x.staff_id AND s.is_active AND s.archived_at IS NULL`,
    [day, wide, gymId],
  );
  const yesterday = new Date(new Date(`${today}T12:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
  const [team, presentToday, presentYesterday, leaveToday, joinees, exits, pendingLeaves, pendingSelf, payroll, recent] = await Promise.all([
    pool.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM staff s
       WHERE s.is_active AND s.archived_at IS NULL AND ($1::boolean OR s.gym_id = $2)`,
      [wide, gymId],
    ),
    presentSql(today),
    presentSql(yesterday),
    pool.query<{ total: number }>(
      `SELECT count(DISTINCT l.staff_id)::int AS total FROM staff_leave_requests l JOIN staff s ON s.id = l.staff_id
       WHERE l.status = 'approved' AND l.leave_date = $1::date AND s.is_active AND s.archived_at IS NULL
         AND ($2::boolean OR s.gym_id = $3)`,
      [today, wide, gymId],
    ),
    pool.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM staff s LEFT JOIN hr_employee_profiles p ON p.staff_id = s.id
       WHERE s.is_active AND s.archived_at IS NULL AND ($1::boolean OR s.gym_id = $2)
         AND to_char(COALESCE(p.joining_date, (s.created_at AT TIME ZONE 'Asia/Kolkata')::date), 'YYYY-MM') = $3`,
      [wide, gymId, month],
    ),
    pool.query<{ total: number }>(
      `SELECT count(DISTINCT id)::int AS total FROM (
         SELECT s.id FROM staff s
         WHERE s.archived_at IS NOT NULL AND to_char(s.archived_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = $3
           AND ($1::boolean OR s.gym_id = $2)
         UNION ALL
         SELECT r.employee_id FROM hr_workforce_records r
         WHERE r.module = 'exit' AND r.status IN ('approved', 'completed', 'closed')
           AND to_char(COALESCE(r.entry_date, (r.created_at AT TIME ZONE 'Asia/Kolkata')::date), 'YYYY-MM') = $3
           AND ($1::boolean OR r.branch_id = $2)
       ) x`,
      [wide, gymId, month],
    ),
    can("hr.leave.manage")
      ? pool.query<{ total: number }>(
          `SELECT count(*)::int AS total FROM staff_leave_requests l JOIN staff s ON s.id = l.staff_id
           WHERE l.status = 'pending' AND ($1::boolean OR s.gym_id = $2)`,
          [isAdmin, gymId],
        )
      : Promise.resolve({ rows: [{ total: 0 }] }),
    can("hr.self_service.view")
      ? pool.query<{ total: number }>(
          `SELECT count(*)::int AS total FROM hr_workforce_records r
           WHERE r.module = 'self_service' AND r.status IN ('pending', 'in_progress') AND ($1::boolean OR r.branch_id = $2)`,
          [isAdmin, gymId],
        )
      : Promise.resolve({ rows: [{ total: 0 }] }),
    can("hr.payroll.view")
      ? pool.query<{ total: number | null; employees: number; records: number; processedOn: string | null }>(
          `SELECT SUM(r.amount)::float8 AS total, count(DISTINCT r.employee_id)::int AS employees, count(*)::int AS records,
                  to_char(MAX(r.updated_at) FILTER (WHERE r.status IN ('approved', 'completed', 'closed')) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS "processedOn"
           FROM hr_workforce_records r
           WHERE r.module = 'payroll' AND ($1::boolean OR r.branch_id = $2)
             AND to_char(COALESCE(r.entry_date, (r.created_at AT TIME ZONE 'Asia/Kolkata')::date), 'YYYY-MM') = $3`,
          [isAdmin, gymId, month],
        )
      : Promise.resolve(null),
    pool.query<{ kind: string; title: string; detail: string; at: string }>(
      `SELECT * FROM (
         (SELECT 'joined' AS kind, s.name AS title, COALESCE(NULLIF(p.designation, ''), s.staff_category, 'Staff') AS detail, s.created_at AS at
            FROM staff s LEFT JOIN hr_employee_profiles p ON p.staff_id = s.id
           WHERE ($1::boolean OR s.gym_id = $2) ORDER BY s.created_at DESC LIMIT 5)
         UNION ALL
         (SELECT 'leave_' || l.status, l.staff_name, to_char(l.leave_date, 'DD Mon YYYY'), l.reviewed_at
            FROM staff_leave_requests l JOIN staff s ON s.id = l.staff_id
           WHERE l.reviewed_at IS NOT NULL AND ($1::boolean OR s.gym_id = $2) ORDER BY l.reviewed_at DESC LIMIT 5)
         UNION ALL
         (SELECT 'leave_requested', l.staff_name, to_char(l.leave_date, 'DD Mon YYYY'), l.created_at
            FROM staff_leave_requests l JOIN staff s ON s.id = l.staff_id
           WHERE ($1::boolean OR s.gym_id = $2) ORDER BY l.created_at DESC LIMIT 5)
         UNION ALL
         (SELECT 'record_' || r.module, r.title, s.name, r.updated_at
            FROM hr_workforce_records r JOIN staff s ON s.id = r.employee_id
           WHERE ($3::boolean OR r.branch_id = $2) ORDER BY r.updated_at DESC LIMIT 5)
       ) x WHERE at IS NOT NULL ORDER BY at DESC LIMIT 6`,
      [wide, gymId, isAdmin],
    ),
  ]);
  const teamTotal = team.rows[0]?.total ?? 0;
  const present = presentToday.rows[0]?.total ?? 0;
  const presentY = presentYesterday.rows[0]?.total ?? 0;
  const onLeave = leaveToday.rows[0]?.total ?? 0;
  const pct = (n: number) => (teamTotal > 0 ? Math.round((n / teamTotal) * 100) : null);
  const p = payroll?.rows[0];
  const showSalary = salaryAccess(actor);
  const candidates = can("hr.recruitment.view")
    ? (await pool.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM hr_candidates c
         WHERE ($1::boolean OR c.branch_id = $2)
         AND ((c.stage = 'hr_screening' AND c.hr_decision = 'pending')
           OR (c.stage = 'department' AND c.department_decision = 'pending')
           OR (c.stage = 'coo' AND c.coo_decision = 'pending')
           OR (c.stage = 'md' AND c.md_decision = 'pending')
           OR (c.stage IN ('md', 'selected') AND c.coo_decision = 'approved' AND c.cfo_budget_decision = 'pending'))`,
        [isAdmin, gymId],
      )).rows[0]?.total ?? 0
    : 0;
  res.json({
    today,
    month,
    companyWide: wide,
    permissions: isAdmin ? ["admin"] : actor.permissions.filter((key) => key.startsWith("hr.")),
    salaryAccess: showSalary,
    team: teamTotal,
    attendance: {
      present,
      pct: pct(present),
      changePct: teamTotal > 0 ? (pct(present) ?? 0) - (pct(presentY) ?? 0) : null,
    },
    onLeave,
    newJoinees: joinees.rows[0]?.total ?? 0,
    exits: exits.rows[0]?.total ?? 0,
    leaveStatus: {
      present,
      onLeave,
      other: Math.max(teamTotal - present - onLeave, 0),
    },
    payroll: p
      ? {
          totalInr: showSalary ? p.total ?? 0 : null,
          employees: p.employees,
          records: p.records,
          processedOn: p.processedOn,
        }
      : null,
    pending: {
      leaves: pendingLeaves.rows[0]?.total ?? 0,
      selfService: pendingSelf.rows[0]?.total ?? 0,
      candidates,
    },
    recent: recent.rows,
  });
});

router.get("/hrms/employees", async (req, res): Promise<void> => {
  await ensureHrmsTables();
  const actor = await authorizeHrms(req, res, "hr.employees.view");
  if (!actor) return;
  const { rows } = await pool.query(
    `SELECT s.id AS "staffId", s.name, s.email, s.employee_code AS "employeeCode",
            s.staff_category AS "staffCategory", s.gym_id AS "gymId", g.name AS "gymName",
            (s.is_active AND s.archived_at IS NULL) AS "isActive",
            COALESCE(p.department, '') AS department, COALESCE(p.designation, '') AS designation,
            COALESCE(p.employment_type, 'full_time') AS "employmentType",
            p.date_of_birth AS "dateOfBirth", COALESCE(p.address, '') AS address,
            COALESCE(p.emergency_contact_name, '') AS "emergencyContactName",
            COALESCE(p.emergency_contact_phone, '') AS "emergencyContactPhone",
            p.joining_date AS "joiningDate", p.probation_end_date AS "probationEndDate",
            COALESCE(p.notes, '') AS notes
     FROM staff s LEFT JOIN gyms g ON g.id = s.gym_id
     LEFT JOIN hr_employee_profiles p ON p.staff_id = s.id
     WHERE ($1::boolean OR s.gym_id = $2)
     ORDER BY s.is_active DESC, s.name, s.id`,
    [companyScope(actor), scopedGymId(actor)],
  );
  res.json(ListHrmsEmployeesResponse.parse(rows));
});

router.put("/hrms/employees/:staffId/profile", async (req, res): Promise<void> => {
  await ensureHrmsTables();
  const params = UpdateHrmsEmployeeProfileParams.safeParse(req.params);
  const body = UpdateHrmsEmployeeProfileBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Check the employee profile fields and try again." });
    return;
  }
  const actor = await authorizeHrms(req, res, "hr.employees.manage");
  if (!actor) return;
  const staff = await selectEmployee(params.data.staffId, actor);
  if (!staff) {
    res.status(404).json({ error: "Existing staff account not found in your access scope." });
    return;
  }
  const input = body.data;
  await pool.query(
    `INSERT INTO hr_employee_profiles (
       staff_id, department, designation, employment_type, date_of_birth, address,
       emergency_contact_name, emergency_contact_phone, joining_date, probation_end_date, notes
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (staff_id) DO UPDATE SET department = EXCLUDED.department,
       designation = EXCLUDED.designation, employment_type = EXCLUDED.employment_type,
       date_of_birth = EXCLUDED.date_of_birth, address = EXCLUDED.address,
       emergency_contact_name = EXCLUDED.emergency_contact_name,
       emergency_contact_phone = EXCLUDED.emergency_contact_phone,
       joining_date = EXCLUDED.joining_date, probation_end_date = EXCLUDED.probation_end_date,
       notes = EXCLUDED.notes, updated_at = now()`,
    [
      params.data.staffId,
      input.department,
      input.designation,
      input.employmentType,
      input.dateOfBirth?.toISOString().slice(0, 10) ?? null,
      input.address,
      input.emergencyContactName,
      input.emergencyContactPhone,
      input.joiningDate?.toISOString().slice(0, 10) ?? null,
      input.probationEndDate?.toISOString().slice(0, 10) ?? null,
      input.notes,
    ],
  );
  const updated = await selectEmployee(params.data.staffId, actor);
  if (!updated) {
    res.status(404).json({ error: "Existing staff account not found in your access scope." });
    return;
  }
  await audit(actor, "profile.updated", "employee", params.data.staffId, {
    fields: Object.keys(input),
  });
  res.json(UpdateHrmsEmployeeProfileResponse.parse(updated));
});

router.get("/hrms/candidates", async (req, res): Promise<void> => {
  await ensureHrmsTables();
  const actor = await authorizeHrms(req, res, "hr.recruitment.view");
  if (!actor) return;
  const { rows } = await pool.query(
    `SELECT c.id, c.name, c.email, c.phone, c.position, c.branch_id AS "branchId",
            g.name AS "branchName", c.source, c.stage, c.hr_decision AS "hrDecision",
            c.department_decision AS "departmentDecision", c.coo_decision AS "cooDecision",
            c.md_decision AS "mdDecision", c.cfo_budget_decision AS "cfoBudgetDecision",
            c.hr_note AS "hrNote", c.department_note AS "departmentNote",
            c.coo_note AS "cooNote", c.md_note AS "mdNote", c.cfo_budget_note AS "cfoBudgetNote",
            c.department_interview_at AS "departmentInterviewAt",
            c.coo_interview_at AS "cooInterviewAt", c.md_interview_at AS "mdInterviewAt",
            c.linked_staff_id AS "linkedStaffId", c.expected_salary AS "expectedSalary",
            c.offer_status AS "offerStatus", c.offered_salary AS "offeredSalary",
            c.created_at AS "createdAt"
     FROM hr_candidates c LEFT JOIN gyms g ON g.id = c.branch_id
     WHERE ($1::boolean OR c.branch_id = $2)
     ORDER BY c.created_at DESC, c.id DESC`,
    [actor.kind === "admin", scopedGymId(actor)],
  );
  res.json(ListHrmsCandidatesResponse.parse(rows.map((row) => candidateForClient(row, actor))));
});

router.post("/hrms/candidates", async (req, res): Promise<void> => {
  await ensureHrmsTables();
  const body = CreateHrmsCandidateBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Enter a candidate name, phone, role, branch, and valid salary estimate." });
    return;
  }
  const actor = await authorizeHrms(req, res, "hr.recruitment.manage");
  if (!actor) return;
  if (body.data.expectedSalary !== null && actor.kind === "staff" &&
    !hasStaffPermission(actor.permissions, "hr.salary.manage")) {
    res.status(403).json({ error: "Salary management permission is required to save expected salary." });
    return;
  }
  const branchId = actor.kind === "admin" ? body.data.branchId : actor.gymId;
  if (actor.kind === "staff" && branchId === null) {
    res.status(403).json({ error: "An assigned branch is required to manage candidates." });
    return;
  }
  if (branchId !== null) {
    const branch = await db.select({ id: gymsTable.id }).from(gymsTable).where(eq(gymsTable.id, branchId)).limit(1);
    if (!branch.length) {
      res.status(400).json({ error: "Choose an existing branch." });
      return;
    }
  }
  const { rows } = await pool.query(
    `INSERT INTO hr_candidates (
       name, email, phone, position, branch_id, source, expected_salary, created_by_kind, created_by_id
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING id, name, email, phone, position, branch_id AS "branchId", source,
       stage, hr_decision AS "hrDecision", department_decision AS "departmentDecision",
       coo_decision AS "cooDecision", md_decision AS "mdDecision",
       cfo_budget_decision AS "cfoBudgetDecision", hr_note AS "hrNote",
       department_note AS "departmentNote", coo_note AS "cooNote", md_note AS "mdNote",
       cfo_budget_note AS "cfoBudgetNote", department_interview_at AS "departmentInterviewAt",
       coo_interview_at AS "cooInterviewAt", md_interview_at AS "mdInterviewAt",
       interview_location AS "interviewLocation", linked_staff_id AS "linkedStaffId",
       expected_salary AS "expectedSalary", offer_status AS "offerStatus",
       offered_salary AS "offeredSalary", created_at AS "createdAt"`,
    [
      body.data.name.trim(),
      body.data.email.trim().toLowerCase(),
      body.data.phone.trim(),
      body.data.position.trim(),
      branchId,
      body.data.source.trim(),
      body.data.expectedSalary,
      actor.kind,
      actor.id,
    ],
  );
  const row = rows[0];
  const branch = row.branchId
    ? await db.select({ name: gymsTable.name }).from(gymsTable).where(eq(gymsTable.id, row.branchId)).limit(1)
    : [];
  const candidate = candidateForClient({ ...row, branchName: branch[0]?.name ?? null }, actor);
  await audit(actor, "candidate.created", "candidate", row.id, { stage: "hr_screening", branchId });
  void notifyHrStaff(branchId, "hr.recruitment.screen", "Candidate awaits HR screening", `${row.name} was added for ${row.position}.`, "/staff/hrms", `hrms:candidate:${row.id}:created`)
    .catch((error) => req.log?.warn({ err: error }, "HR candidate notification failed"));
  res.status(201).json(ListHrmsCandidatesResponse.parse([candidate])[0]);
});

router.post("/hrms/candidates/:candidateId/decision", async (req, res): Promise<void> => {
  await ensureHrmsTables();
  const params = DecideHrmsCandidateStageParams.safeParse(req.params);
  const body = DecideHrmsCandidateStageBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Choose a valid hiring stage, decision, note, and interview time." });
    return;
  }
  const permission = candidateDecisionPermission(body.data.stage);
  const actor = await authorizeHrms(req, res, permission);
  if (!actor) return;
  if (body.data.stage === "cfo_budget" && actor.kind === "staff" &&
    !hasStaffPermission(actor.permissions, "hr.salary.view")) {
    res.status(403).json({ error: "Salary visibility permission is also required for CFO budget review." });
    return;
  }
  const client = await pool.connect();
  let candidate: Record<string, unknown> | undefined;
  let branchId: number | null = null;
  try {
    await client.query("BEGIN");
    const locked = await client.query(
      `SELECT c.*, g.name AS branch_name
       FROM hr_candidates c LEFT JOIN gyms g ON g.id = c.branch_id
       WHERE c.id = $1 AND ($2::boolean OR c.branch_id = $3)
       FOR UPDATE OF c`,
      [params.data.candidateId, actor.kind === "admin", scopedGymId(actor)],
    );
    const existing = locked.rows[0] as Record<string, unknown> | undefined;
    if (!existing) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Candidate not found in your access scope." });
      return;
    }
    const candidateState: CandidateStateForDecision = {
      stage: String(existing.stage) as CandidateStateForDecision["stage"],
      hrDecision: String(existing.hr_decision) as CandidateStateForDecision["hrDecision"],
      departmentDecision: String(existing.department_decision) as CandidateStateForDecision["departmentDecision"],
      cooDecision: String(existing.coo_decision) as CandidateStateForDecision["cooDecision"],
      mdDecision: String(existing.md_decision) as CandidateStateForDecision["mdDecision"],
      cfoBudgetDecision: String(existing.cfo_budget_decision) as CandidateStateForDecision["cfoBudgetDecision"],
      offerStatus: String(existing.offer_status) as CandidateStateForDecision["offerStatus"],
    };
    const evaluation = evaluateCandidateDecision(candidateState, {
      stage: body.data.stage,
      decision: body.data.decision,
      note: body.data.note,
      scheduledAt: body.data.scheduledAt,
    });
    if (!evaluation.ok) {
      await client.query("ROLLBACK");
      res.status(400).json({ error: evaluation.error });
      return;
    }
    const patch = evaluation.patch;
    const decisionValue = body.data.stage === "md" && body.data.decision === "approved"
      ? "pending"
      : body.data.decision;
    const locationParameter = "interviewColumn" in patch ? "$6" : "$5";
    const updated = await client.query(
      `UPDATE hr_candidates
       SET ${patch.column} = $2, ${patch.noteColumn} = $3, stage = $4,
           ${"interviewColumn" in patch ? `${patch.interviewColumn} = $5,` : ""}
           interview_location = ${locationParameter}, updated_at = now()
       WHERE id = $1
       RETURNING id, name, email, phone, position, branch_id AS "branchId", source,
         stage, hr_decision AS "hrDecision", department_decision AS "departmentDecision",
         coo_decision AS "cooDecision", md_decision AS "mdDecision",
         cfo_budget_decision AS "cfoBudgetDecision", hr_note AS "hrNote",
         department_note AS "departmentNote", coo_note AS "cooNote", md_note AS "mdNote",
         cfo_budget_note AS "cfoBudgetNote", department_interview_at AS "departmentInterviewAt",
         coo_interview_at AS "cooInterviewAt", md_interview_at AS "mdInterviewAt",
         interview_location AS "interviewLocation", linked_staff_id AS "linkedStaffId",
         expected_salary AS "expectedSalary", offer_status AS "offerStatus",
         offered_salary AS "offeredSalary", created_at AS "createdAt"`,
      "interviewColumn" in patch
        ? [params.data.candidateId, decisionValue, body.data.note.trim(), patch.nextStage, body.data.scheduledAt, INTERVIEW_LOCATION]
        : [params.data.candidateId, decisionValue, body.data.note.trim(), patch.nextStage, INTERVIEW_LOCATION],
    );
    candidate = updated.rows[0] as Record<string, unknown> | undefined;
    branchId = existing.branch_id == null ? null : Number(existing.branch_id);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  if (!candidate) {
    res.status(500).json({ error: "Candidate decision could not be saved." });
    return;
  }
  const branch = branchId
    ? await db.select({ name: gymsTable.name }).from(gymsTable).where(eq(gymsTable.id, branchId)).limit(1)
    : [];
  const response = ListHrmsCandidatesResponse.parse([candidateForClient({
    ...candidate,
    branchName: branch[0]?.name ?? null,
  }, actor)])[0];
  await audit(actor, `candidate.${body.data.stage}.${body.data.decision}`, "candidate", params.data.candidateId, {
    stage: body.data.stage,
    branchId,
    interviewLocation: ["department", "coo", "md"].includes(body.data.stage) ? INTERVIEW_LOCATION : undefined,
  });
  if (branchId) {
    const nextPermission = body.data.stage === "hr_screening" && body.data.decision === "approved"
      ? "hr.recruitment.department"
      : body.data.stage === "department" && body.data.decision === "approved"
        ? "hr.recruitment.coo"
        : body.data.stage === "coo" && body.data.decision === "approved"
          ? "hr.recruitment.md"
          : body.data.stage === "coo" && body.data.decision === "rejected"
            ? "hr.recruitment.manage"
            : body.data.stage === "md" && body.data.decision === "selected"
              ? "hr.offers.manage"
              : body.data.stage === "cfo_budget" && body.data.decision === "approved"
                ? "hr.offers.manage"
                : null;
    if (nextPermission) {
      void notifyHrStaff(branchId, nextPermission, "Candidate approval needs the next step", `A candidate moved forward in ${body.data.stage.replaceAll("_", " ")}.`, "/staff/hrms", `hrms:candidate:${params.data.candidateId}:${body.data.stage}`)
        .catch((error) => req.log?.warn({ err: error }, "HR approval notification failed"));
    }
  }
  res.json(response);
});

router.post("/hrms/candidates/:candidateId/offer", async (req, res): Promise<void> => {
  await ensureHrmsTables();
  const params = ReleaseHrmsCandidateOfferParams.safeParse(req.params);
  const body = ReleaseHrmsCandidateOfferBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Enter a valid offer salary." });
    return;
  }
  const actor = await authorizeHrms(req, res, "hr.offers.manage");
  if (!actor) return;
  if (actor.kind === "staff" &&
    (!hasStaffPermission(actor.permissions, "hr.salary.view") ||
      !hasStaffPermission(actor.permissions, "hr.salary.manage"))) {
    res.status(403).json({ error: "Salary view and management permissions are required to release an offer." });
    return;
  }
  const { rows } = await pool.query(
    `UPDATE hr_candidates
     SET offer_status = 'released', offered_salary = $2,
         stage = 'offer_released', updated_at = now()
     WHERE id = $1 AND ($3::boolean OR branch_id = $4)
       AND stage = 'selected' AND md_decision = 'selected'
       AND cfo_budget_decision = 'approved' AND offer_status = 'not_ready'
     RETURNING id, name, email, phone, position, branch_id AS "branchId", source,
       stage, hr_decision AS "hrDecision", department_decision AS "departmentDecision",
       coo_decision AS "cooDecision", md_decision AS "mdDecision",
       cfo_budget_decision AS "cfoBudgetDecision", hr_note AS "hrNote",
       department_note AS "departmentNote", coo_note AS "cooNote", md_note AS "mdNote",
       cfo_budget_note AS "cfoBudgetNote", department_interview_at AS "departmentInterviewAt",
       coo_interview_at AS "cooInterviewAt", md_interview_at AS "mdInterviewAt",
       interview_location AS "interviewLocation", linked_staff_id AS "linkedStaffId",
       expected_salary AS "expectedSalary", offer_status AS "offerStatus",
       offered_salary AS "offeredSalary", created_at AS "createdAt"`,
    [params.data.candidateId, body.data.offeredSalary, actor.kind === "admin", scopedGymId(actor)],
  );
  const candidate = rows[0] as Record<string, unknown> | undefined;
  if (!candidate) {
    const found = await pool.query<{ id: number }>(
      `SELECT id FROM hr_candidates WHERE id = $1 AND ($2::boolean OR branch_id = $3)`,
      [params.data.candidateId, actor.kind === "admin", scopedGymId(actor)],
    );
    if (!found.rows.length) {
      res.status(404).json({ error: "Candidate not found in your access scope." });
      return;
    }
    res.status(400).json({ error: "The offer requires MD final selection and CFO budget approval." });
    return;
  }
  const branch = candidate.branchId
    ? await db.select({ name: gymsTable.name }).from(gymsTable).where(eq(gymsTable.id, candidate.branchId as number)).limit(1)
    : [];
  const response = ReleaseHrmsCandidateOfferResponse.parse({
    ...candidateForClient({ ...candidate, branchName: branch[0]?.name ?? null }, actor),
  });
  await audit(actor, "candidate.offer.released", "candidate", params.data.candidateId, {
    branchId: candidate.branchId,
    salaryRecorded: true,
  });
  if (candidate.branchId != null) {
    void notifyHrStaff(candidate.branchId as number, "hr.onboarding.manage", "Candidate offer released", `${candidate.name} is ready for onboarding.`, "/staff/hrms", `hrms:candidate:${params.data.candidateId}:offer`)
      .catch((error) => req.log?.warn({ err: error }, "HR offer notification failed"));
  }
  res.json(response);
});

router.post("/hrms/candidates/:candidateId/onboard", async (req, res): Promise<void> => {
  await ensureHrmsTables();
  const params = OnboardHrmsCandidateParams.safeParse(req.params);
  const body = OnboardHrmsCandidateBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Choose an existing staff account to start onboarding." });
    return;
  }
  const actor = await authorizeHrms(req, res, "hr.onboarding.manage");
  if (!actor) return;
  const client = await pool.connect();
  let candidate: Record<string, unknown> | undefined;
  try {
    await client.query("BEGIN");
    const { rows: candidateRows } = await client.query(
      `SELECT * FROM hr_candidates
       WHERE id = $1 AND ($2::boolean OR branch_id = $3)
       FOR UPDATE`,
      [params.data.candidateId, actor.kind === "admin", scopedGymId(actor)],
    );
    const existing = candidateRows[0] as Record<string, unknown> | undefined;
    if (!existing) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Candidate not found in your access scope." });
      return;
    }
    if (existing.offer_status !== "released" || existing.stage !== "offer_released") {
      await client.query("ROLLBACK");
      res.status(400).json({ error: "Release the offer after MD selection and CFO approval before onboarding." });
      return;
    }
    const { rows: staffRows } = await client.query(
      `SELECT id, name, email, whatsapp_mobile, gym_id AS "gymId"
       FROM staff WHERE id = $1 AND ($2::boolean OR gym_id = $3)
         AND is_active = true AND archived_at IS NULL
       FOR UPDATE`,
      [body.data.staffId, actor.kind === "admin", scopedGymId(actor)],
    );
    const staff = staffRows[0] as Record<string, unknown> | undefined;
    if (!staff) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Existing active staff account not found in your access scope." });
      return;
    }
    const { rows: linkedRows } = await client.query(
      `SELECT id FROM hr_candidates
       WHERE linked_staff_id = $1 AND id <> $2
       LIMIT 1`,
      [body.data.staffId, params.data.candidateId],
    );
    if (linkedRows.length) {
      await client.query("ROLLBACK");
      res.status(409).json({ error: "This staff account is already linked to another candidate record." });
      return;
    }
    const candidateEmail = String(existing.email ?? "").trim().toLowerCase();
    const staffEmail = String(staff.email ?? "").trim().toLowerCase();
    const candidatePhone = normalizePhoneForIdentityMatch(String(existing.phone ?? ""));
    const staffPhone = normalizePhoneForIdentityMatch(String(staff.whatsapp_mobile ?? ""));
    if ((!candidateEmail || candidateEmail !== staffEmail) &&
      (!candidatePhone || candidatePhone !== staffPhone)) {
      await client.query("ROLLBACK");
      res.status(409).json({ error: "The candidate email or phone must match the existing staff account before linking." });
      return;
    }
    if (existing.branch_id != null && Number(existing.branch_id) !== Number(staff.gymId)) {
      await client.query("ROLLBACK");
      res.status(409).json({ error: "Move the staff account through the supported branch workflow before linking this candidate." });
      return;
    }
    await client.query(
      `UPDATE hr_candidates SET stage = 'onboarding', linked_staff_id = $2, updated_at = now()
       WHERE id = $1`,
      [params.data.candidateId, body.data.staffId],
    );
    await client.query(
      `INSERT INTO hr_workforce_records (
         module, employee_id, branch_id, title, description, status, entry_date,
         metadata, created_by_kind, created_by_id
       ) VALUES ('onboarding', $1, $2, $3, $4, 'in_progress', CURRENT_DATE, $5::jsonb, $6, $7)
       ON CONFLICT DO NOTHING`,
      [
        body.data.staffId,
        staff.gymId,
        `Onboarding: ${existing.position}`,
        `Started after offer release for candidate ${existing.name}.`,
        JSON.stringify({ candidateId: params.data.candidateId, source: "recruitment" }),
        actor.kind,
        actor.id,
      ],
    );
    const { rows } = await client.query(
      `SELECT c.id, c.name, c.email, c.phone, c.position, c.branch_id AS "branchId",
         g.name AS "branchName", c.source, c.stage, c.hr_decision AS "hrDecision",
         c.department_decision AS "departmentDecision", c.coo_decision AS "cooDecision",
         c.md_decision AS "mdDecision", c.cfo_budget_decision AS "cfoBudgetDecision",
         c.hr_note AS "hrNote", c.department_note AS "departmentNote",
         c.coo_note AS "cooNote", c.md_note AS "mdNote", c.cfo_budget_note AS "cfoBudgetNote",
         c.department_interview_at AS "departmentInterviewAt",
         c.coo_interview_at AS "cooInterviewAt", c.md_interview_at AS "mdInterviewAt",
         c.interview_location AS "interviewLocation", c.linked_staff_id AS "linkedStaffId",
         c.expected_salary AS "expectedSalary", c.offer_status AS "offerStatus",
         c.offered_salary AS "offeredSalary", c.created_at AS "createdAt"
       FROM hr_candidates c LEFT JOIN gyms g ON g.id = c.branch_id WHERE c.id = $1`,
      [params.data.candidateId],
    );
    candidate = rows[0] as Record<string, unknown> | undefined;
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if ((error as { code?: string }).code === "23505") {
      res.status(409).json({ error: "This staff account is already linked to another candidate record." });
      return;
    }
    throw error;
  } finally {
    client.release();
  }
  if (!candidate) {
    res.status(500).json({ error: "Onboarding could not be loaded after saving." });
    return;
  }
  await audit(actor, "candidate.onboarding.started", "candidate", params.data.candidateId, {
    staffId: body.data.staffId,
  });
  res.json(OnboardHrmsCandidateResponse.parse(candidateForClient(candidate, actor)));
});

router.get("/hrms/candidates/:candidateId/onboarding-staff", async (req, res): Promise<void> => {
  await ensureHrmsTables();
  const params = ListHrmsOnboardingStaffParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Choose a valid candidate." });
    return;
  }
  const actor = await authorizeHrms(req, res, "hr.onboarding.manage");
  if (!actor) return;
  const { rows: candidateRows } = await pool.query(
    `SELECT id, name, email, phone, branch_id AS "branchId", stage, offer_status AS "offerStatus"
     FROM hr_candidates WHERE id = $1 AND ($2::boolean OR branch_id = $3)`,
    [params.data.candidateId, actor.kind === "admin", scopedGymId(actor)],
  );
  const candidate = candidateRows[0] as Record<string, unknown> | undefined;
  if (!candidate) {
    res.status(404).json({ error: "Candidate not found in your access scope." });
    return;
  }
  if (candidate.stage !== "offer_released" || candidate.offerStatus !== "released") {
    res.status(409).json({ error: "Release the offer before matching an existing staff account." });
    return;
  }
  const { rows: staffRows } = await pool.query(
    `SELECT id AS "staffId", name, email, whatsapp_mobile AS phone, gym_id AS "gymId"
     FROM staff WHERE is_active = true AND archived_at IS NULL
       AND ($1::boolean OR gym_id = $2)
     ORDER BY name, id`,
    [actor.kind === "admin", candidate.branchId ?? scopedGymId(actor)],
  );
  const email = String(candidate.email ?? "").trim().toLowerCase();
  const phone = normalizePhoneForIdentityMatch(String(candidate.phone ?? ""));
  const matches = staffRows.filter((staff) =>
    (email !== "" && String(staff.email ?? "").trim().toLowerCase() === email) ||
    (phone !== "" && normalizePhoneForIdentityMatch(String(staff.phone ?? "")) === phone),
  );
  res.json(ListHrmsOnboardingStaffResponse.parse(matches.map(({ phone: _phone, ...staff }) => staff)));
});

router.get("/hrms/records", async (req, res): Promise<void> => {
  await ensureHrmsTables();
  const parsed = ListHrmsRecordsQueryParams.safeParse(req.query);
  const module = parsed.success ? moduleFromQuery(parsed.data.module) : null;
  if (!module) {
    res.status(400).json({ error: "Choose a valid HR module." });
    return;
  }
  const actor = await authorizeHrms(req, res, permissionForModule(module, "view"));
  if (!actor) return;
  const { rows } = await pool.query(
    `SELECT r.id, r.module, r.employee_id AS "employeeId", s.name AS "employeeName",
            r.branch_id AS "branchId", r.title, r.description, r.status,
            r.entry_date AS "entryDate", r.amount, r.metadata,
            r.created_at AS "createdAt", r.updated_at AS "updatedAt"
     FROM hr_workforce_records r JOIN staff s ON s.id = r.employee_id
     WHERE r.module = $1 AND ($2::boolean OR r.branch_id = $3)
     ORDER BY r.created_at DESC, r.id DESC
     LIMIT 500`,
    [module, actor.kind === "admin", scopedGymId(actor)],
  );
  const showSalary = salaryAccess(actor);
  const records = rows.map((row) => ({
    ...row,
    amount: module === "payroll" && !showSalary ? null : row.amount,
    metadata: recordMetadataForClient(module, row.metadata, actor),
  }));
  res.json(ListHrmsRecordsResponse.parse(records));
});

router.post("/hrms/records", async (req, res): Promise<void> => {
  await ensureHrmsTables();
  const body = CreateHrmsRecordBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Check the workforce record fields and try again." });
    return;
  }
  const module = moduleFromQuery(body.data.module);
  if (!module || module === "self_service") {
    res.status(400).json({ error: "Choose a managed HR module; self-service requests use the employee request form." });
    return;
  }
  const actor = await authorizeHrms(req, res, permissionForModule(module, "manage"));
  if (!actor) return;
  if (body.data.amount !== null && actor.kind === "staff" &&
    !hasStaffPermission(actor.permissions, "hr.salary.manage")) {
    res.status(403).json({ error: "Salary management permission is required to save amounts." });
    return;
  }
  const employee = await selectEmployee(body.data.employeeId, actor);
  if (!employee) {
    res.status(404).json({ error: "Employee not found in your access scope." });
    return;
  }
  const metadata = safeMetadata(body.data.metadata);
  if (JSON.stringify(metadata).length > 12000) {
    res.status(400).json({ error: "Record details are too large." });
    return;
  }
  const { rows } = await pool.query(
    `INSERT INTO hr_workforce_records (
       module, employee_id, branch_id, title, description, status, entry_date, amount,
       metadata, created_by_kind, created_by_id
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)
     RETURNING id, module, employee_id AS "employeeId", branch_id AS "branchId",
       title, description, status, entry_date AS "entryDate", amount, metadata,
       created_at AS "createdAt", updated_at AS "updatedAt"`,
    [
      module,
      body.data.employeeId,
      employee.gymId,
      body.data.title.trim(),
      body.data.description,
      body.data.status.trim(),
      body.data.entryDate?.toISOString().slice(0, 10) ?? null,
      body.data.amount,
      JSON.stringify(metadata),
      actor.kind,
      actor.id,
    ],
  );
  const record = { ...rows[0], employeeName: employee.name } as Record<string, unknown>;
  const response = ListHrmsRecordsResponse.parse([{
    ...record,
    amount: salaryAccess(actor) ? record.amount : null,
    metadata: recordMetadataForClient(module, record.metadata, actor),
  }])[0];
  await audit(actor, `${module}.record.created`, "record", response.id, { employeeId: body.data.employeeId });
  if (module === "grievance" && employee.gymId != null) {
    void notifyHrStaff(employee.gymId as number, "hr.grievance.view", "New employee grievance", `${employee.name} submitted a grievance.`, "/staff/hrms", `hrms:grievance:${response.id}`)
      .catch((error) => req.log?.warn({ err: error }, "HR grievance notification failed"));
  }
  res.status(201).json(response);
});

router.patch("/hrms/records/:recordId", async (req, res): Promise<void> => {
  await ensureHrmsTables();
  const params = UpdateHrmsRecordParams.safeParse(req.params);
  const body = UpdateHrmsRecordBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Check the workforce record fields and try again." });
    return;
  }
  const { rows: existingRows } = await pool.query<{
    id: number;
    module: HrmsModule;
    employee_id: number;
  }>(
    `SELECT r.id, r.module, r.employee_id
     FROM hr_workforce_records r JOIN staff s ON s.id = r.employee_id
     WHERE r.id = $1 AND (
       $2::boolean OR EXISTS (
         SELECT 1 FROM staff current_staff
         WHERE current_staff.id = $3 AND current_staff.gym_id = r.branch_id
           AND current_staff.is_active = true AND current_staff.archived_at IS NULL
       )
     )`,
    [params.data.recordId, Boolean(req.session.adminId), req.session.staffId ?? -1],
  );
  const existing = existingRows[0];
  if (!existing) {
    res.status(404).json({ error: "Workforce record not found in your access scope." });
    return;
  }
  const actor = await authorizeHrms(req, res, permissionForModule(existing.module, "manage"));
  if (!actor) return;
  if (body.data.amount !== null && actor.kind === "staff" &&
    !hasStaffPermission(actor.permissions, "hr.salary.manage")) {
    res.status(403).json({ error: "Salary management permission is required to save amounts." });
    return;
  }
  const metadata = safeMetadata(body.data.metadata);
  if (JSON.stringify(metadata).length > 12000) {
    res.status(400).json({ error: "Record details are too large." });
    return;
  }
  const { rows } = await pool.query(
    `UPDATE hr_workforce_records r
     SET title = $2, description = $3, status = $4, entry_date = $5, amount = $6,
         metadata = $7::jsonb, updated_at = now()
     FROM staff s
     WHERE r.id = $1 AND r.employee_id = s.id
       AND ($8::boolean OR r.branch_id = $9)
     RETURNING r.id, r.module, r.employee_id AS "employeeId", s.name AS "employeeName",
       r.branch_id AS "branchId", r.title, r.description, r.status,
       r.entry_date AS "entryDate", r.amount, r.metadata,
       r.created_at AS "createdAt", r.updated_at AS "updatedAt"`,
    [
      params.data.recordId,
      body.data.title.trim(),
      body.data.description,
      body.data.status.trim(),
      body.data.entryDate?.toISOString().slice(0, 10) ?? null,
      body.data.amount,
      JSON.stringify(metadata),
      actor.kind === "admin",
      scopedGymId(actor),
    ],
  );
  if (!rows[0]) {
    res.status(404).json({ error: "Workforce record not found in your access scope." });
    return;
  }
  const response = UpdateHrmsRecordResponse.parse({
    ...rows[0],
    amount: ["payroll", "salary"].includes(existing.module) && !salaryAccess(actor) ? null : rows[0].amount,
    metadata: recordMetadataForClient(existing.module, rows[0].metadata, actor),
  });
  await audit(actor, `${existing.module}.record.updated`, "record", response.id, {
    employeeId: existing.employee_id,
  });
  res.json(response);
});

router.get("/hrms/leaves", async (req, res): Promise<void> => {
  const actor = await authorizeHrms(req, res, "hr.leave.manage");
  if (!actor) return;
  const query = db
    .select({
      id: staffLeaveRequestsTable.id,
      staffId: staffLeaveRequestsTable.staffId,
      staffName: staffLeaveRequestsTable.staffName,
      staffCategory: staffLeaveRequestsTable.staffCategory,
      gymId: staffLeaveRequestsTable.gymId,
      gymName: staffLeaveRequestsTable.gymName,
      leaveDate: staffLeaveRequestsTable.leaveDate,
      reason: staffLeaveRequestsTable.reason,
      status: staffLeaveRequestsTable.status,
      reviewerNote: staffLeaveRequestsTable.reviewerNote,
      reviewedAt: staffLeaveRequestsTable.reviewedAt,
      createdAt: staffLeaveRequestsTable.createdAt,
    })
    .from(staffLeaveRequestsTable);
  const requests = actor.kind === "admin"
    ? await query.orderBy(desc(staffLeaveRequestsTable.createdAt), desc(staffLeaveRequestsTable.id))
    : await db
        .select({
          id: staffLeaveRequestsTable.id,
          staffId: staffLeaveRequestsTable.staffId,
          staffName: staffLeaveRequestsTable.staffName,
          staffCategory: staffLeaveRequestsTable.staffCategory,
          gymId: staffLeaveRequestsTable.gymId,
          gymName: staffLeaveRequestsTable.gymName,
          leaveDate: staffLeaveRequestsTable.leaveDate,
          reason: staffLeaveRequestsTable.reason,
          status: staffLeaveRequestsTable.status,
          reviewerNote: staffLeaveRequestsTable.reviewerNote,
          reviewedAt: staffLeaveRequestsTable.reviewedAt,
          createdAt: staffLeaveRequestsTable.createdAt,
        })
        .from(staffLeaveRequestsTable)
        .where(eq(staffLeaveRequestsTable.gymId, scopedGymId(actor)))
        .orderBy(desc(staffLeaveRequestsTable.createdAt), desc(staffLeaveRequestsTable.id));
  res.json(ListHrmsLeavesResponse.parse({ requests }));
});

router.patch("/hrms/leaves/:leaveId", async (req, res): Promise<void> => {
  const params = ReviewHrmsLeaveParams.safeParse(req.params);
  const body = ReviewHrmsLeaveBody.safeParse(req.body);
  const reviewerNote = typeof req.body?.reviewerNote === "string" ? req.body.reviewerNote.trim() : "";
  if (!params.success || !body.success || (body.data.status === "rejected" && reviewerNote.length < 2)) {
    res.status(400).json({ error: "Choose approve or reject; rejected requests need a short reason." });
    return;
  }
  const actor = await authorizeHrms(req, res, "hr.leave.manage");
  if (!actor) return;
  const { rows } = await pool.query(
    `UPDATE staff_leave_requests l
     SET status = $2, reviewer_note = $3, reviewed_by_admin_id = $4,
         reviewed_by_staff_id = $5, reviewed_at = now()
     FROM staff s
     WHERE l.id = $1 AND l.staff_id = s.id AND l.status = 'pending'
       AND ($6::boolean OR s.gym_id = $7)
     RETURNING l.id, l.staff_id AS "staffId", l.staff_name AS "staffName",
       l.staff_category AS "staffCategory", l.gym_id AS "gymId", l.gym_name AS "gymName",
       l.leave_date AS "leaveDate", l.reason, l.status, l.reviewer_note AS "reviewerNote",
       l.reviewed_at AS "reviewedAt", l.created_at AS "createdAt"`,
    [
      params.data.leaveId,
      body.data.status,
      reviewerNote || null,
      actor.kind === "admin" ? actor.id : null,
      actor.kind === "staff" ? actor.id : null,
      actor.kind === "admin",
      scopedGymId(actor),
    ],
  );
  const request = rows[0] as Record<string, unknown> | undefined;
  if (!request) {
    const { rows: existing } = await pool.query(
      `SELECT l.id, l.status, l.staff_id AS "staffId"
       FROM staff_leave_requests l JOIN staff s ON s.id = l.staff_id
       WHERE l.id = $1 AND ($2::boolean OR s.gym_id = $3)`,
      [params.data.leaveId, actor.kind === "admin", scopedGymId(actor)],
    );
    if (!existing.length) {
      res.status(404).json({ error: "Leave request not found in your access scope." });
      return;
    }
    res.status(409).json({ error: "This leave request has already been reviewed." });
    return;
  }
  const response = ReviewHrmsLeaveResponse.parse({ request });
  await audit(actor, `leave.${body.data.status}`, "leave", params.data.leaveId, {
    staffId: request.staffId,
  });
  void notifyStaff(
    Number(request.staffId),
    body.data.status === "approved" ? "Leave request approved" : "Leave request rejected",
    body.data.status === "approved" ? "Your leave request has been approved." : `Your leave request was rejected. ${reviewerNote}`,
    "/staff/hrms",
    `hrms:leave:${params.data.leaveId}:${body.data.status}`,
  ).catch((error) => req.log?.warn({ err: error, staffId: request.staffId }, "Leave decision notification failed"));
  res.json(response);
});

router.get("/hrms/attendance", async (req, res): Promise<void> => {
  const fromQuery = parseDateQuery(req.query.from);
  const toQuery = parseDateQuery(req.query.to);
  const parsed = fromQuery === null || toQuery === null
    ? null
    : ListHrmsAttendanceQueryParams.safeParse({
        ...(fromQuery ? { from: fromQuery } : {}),
        ...(toQuery ? { to: toQuery } : {}),
      });
  if (!parsed || !parsed.success ||
    (parsed.data.from && parsed.data.to && parsed.data.from > parsed.data.to)) {
    res.status(400).json({ error: "Choose a valid attendance date range." });
    return;
  }
  const actor = await authorizeHrms(req, res, "hr.attendance.view");
  if (!actor) return;
  const now = new Date();
  const istToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
  const to = parsed.data.to?.toISOString().slice(0, 10) ?? istToday;
  const from = parsed.data.from?.toISOString().slice(0, 10);
  const defaultFrom = parsed.data.from ? from : new Date(new Date(`${istToday}T00:00:00+05:30`).getTime() - 29 * 86400000)
    .toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const rangeFrom = from ?? defaultFrom;
  await ensureKioskTables();
  // Kiosk QR sessions appear as in/out punches next to biometric punches.
  // Their ids are negative so they never collide with biometric event ids.
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT e.id, e.staff_id AS "staffId", COALESCE(s.name, e.staff_name) AS "staffName",
              e.gym_id AS "gymId", e.device_code AS "deviceCode",
              e.occurred_at AS "occurredAt", e.direction, e.punch_code AS "punchCode"
       FROM biometric_staff_events e JOIN staff s ON s.id = e.staff_id
       WHERE e.occurred_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND e.occurred_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND ($3::boolean OR e.gym_id = $4)
       UNION ALL
       SELECT -(k.id * 2), k.staff_id, s.name, k.gym_id, 'KIOSK-' || k.device_in_id,
              k.checked_in_at, 'in', 'QR'
       FROM kiosk_staff_attendance k JOIN staff s ON s.id = k.staff_id
       WHERE k.checked_in_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND k.checked_in_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND ($3::boolean OR k.gym_id = $4)
       UNION ALL
       SELECT -(k.id * 2 + 1), k.staff_id, s.name, k.gym_id, 'KIOSK-' || k.device_out_id,
              k.checked_out_at, 'out', 'QR'
       FROM kiosk_staff_attendance k JOIN staff s ON s.id = k.staff_id
       WHERE k.checked_out_at IS NOT NULL
         AND k.checked_out_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND k.checked_out_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
         AND ($3::boolean OR k.gym_id = $4)
     ) x ORDER BY "occurredAt" DESC, id DESC LIMIT 500`,
    [rangeFrom, to, companyScope(actor), scopedGymId(actor)],
  );
  res.json(ListHrmsAttendanceResponse.parse(rows));
});

router.get("/hrms/me", async (req, res): Promise<void> => {
  await ensureHrmsTables();
  const actor = await requireSignedInStaff(req, res);
  if (!actor) return;
  const employee = await selectEmployee(actor.id, actor, true);
  if (!employee) {
    res.status(404).json({ error: "Your staff profile is not available." });
    return;
  }
  res.json(GetHrmsSelfResponse.parse(employee));
});

router.get("/hrms/self-service", async (req, res): Promise<void> => {
  await ensureHrmsTables();
  const actor = await requireSignedInStaff(req, res);
  if (!actor) return;
  const { rows } = await pool.query(
    `SELECT r.id, r.module, r.employee_id AS "employeeId", s.name AS "employeeName",
            r.branch_id AS "branchId", r.title, r.description, r.status,
            r.entry_date AS "entryDate", r.amount, r.metadata,
            r.created_at AS "createdAt", r.updated_at AS "updatedAt"
     FROM hr_workforce_records r JOIN staff s ON s.id = r.employee_id
     WHERE r.module = 'self_service' AND r.employee_id = $1
     ORDER BY r.created_at DESC, r.id DESC`,
    [actor.id],
  );
  res.json(ListHrmsSelfServiceRequestsResponse.parse(rows));
});

router.post("/hrms/self-service", async (req, res): Promise<void> => {
  await ensureHrmsTables();
  const body = CreateHrmsSelfServiceRequestBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Enter a short title and description for your request." });
    return;
  }
  const actor = await requireSignedInStaff(req, res);
  if (!actor) return;
  const staff = await db.select({ name: staffTable.name, gymId: staffTable.gymId })
    .from(staffTable).where(eq(staffTable.id, actor.id)).limit(1);
  if (!staff[0]) {
    res.status(404).json({ error: "Your staff profile is not available." });
    return;
  }
  const { rows } = await pool.query(
    `INSERT INTO hr_workforce_records (
       module, employee_id, branch_id, title, description, status, metadata,
       created_by_kind, created_by_id
     ) VALUES ('self_service', $1, $2, $3, $4, 'pending', '{}'::jsonb, 'staff', $1)
     RETURNING id, module, employee_id AS "employeeId", branch_id AS "branchId",
       title, description, status, entry_date AS "entryDate", amount, metadata,
       created_at AS "createdAt", updated_at AS "updatedAt"`,
    [actor.id, staff[0].gymId, body.data.title.trim(), body.data.description.trim()],
  );
  const request = {
    ...rows[0],
    employeeName: staff[0].name,
  };
  const response = ListHrmsSelfServiceRequestsResponse.parse([request])[0];
  await audit(actor, "self_service.request.created", "record", response.id, { employeeId: actor.id });
  if (staff[0].gymId != null) {
    void notifyHrStaff(staff[0].gymId, "hr.self_service.view", "Employee request needs review", `${staff[0].name} submitted ${body.data.title.trim()}.`, "/staff/hrms", `hrms:self-service:${response.id}`)
      .catch((error) => req.log?.warn({ err: error }, "HR self-service notification failed"));
  }
  res.status(201).json(response);
});

export default router;
