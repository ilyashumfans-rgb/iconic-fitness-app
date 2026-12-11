import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { pool } from "@workspace/db";
import { loadStaffOrUnauthorized } from "../lib/staffAuth";
import { ensureKioskTables } from "../lib/kioskStore";
import { ensureMemberServicesSchema } from "../lib/memberServices";
import { ensureGtDeskSchema } from "./gtDesk";
import { notifyStaff } from "./hrms";

/**
 * Fitness Manager (FM) desk for the mobile studio app: live trainer-team
 * figures, team tasks (assign → start → submit → approve), trainer targets,
 * ratings, workout plans, assessments and team HR (leave approvals, attendance).
 * Only staff in the `fitness_manager` category with an assigned branch can use
 * `/staff/fm/*`; every read/write is limited to that branch.
 * `/staff/team-tasks/*` is the assignee side (any staff, own tasks only).
 */
const router = Router();

/** Staff categories that make up the FM's trainer team. */
export const FM_TEAM_CATEGORIES = ["pt_trainer", "general_trainer", "self_experts"] as const;

const istToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const IST_DAY = (col: string) => `to_char(${col} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`;
const prevMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

let schemaReady: Promise<void> | null = null;
export function ensureTeamTasksSchema(): Promise<void> {
  schemaReady ??= (async () => {
    await pool.query(`CREATE TABLE IF NOT EXISTS staff_team_tasks (
      id serial PRIMARY KEY,
      gym_id integer NOT NULL,
      created_by_staff_id integer NOT NULL,
      assignee_staff_id integer NOT NULL,
      title text NOT NULL,
      description text NOT NULL DEFAULT '',
      priority text NOT NULL DEFAULT 'normal',
      due_date date,
      status text NOT NULL DEFAULT 'assigned',
      submit_note text NOT NULL DEFAULT '',
      review_note text NOT NULL DEFAULT '',
      started_at timestamptz,
      submitted_at timestamptz,
      reviewed_at timestamptz,
      reviewed_by_staff_id integer,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS staff_team_tasks_gym_idx ON staff_team_tasks(gym_id, status, created_at DESC)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS staff_team_tasks_assignee_idx ON staff_team_tasks(assignee_staff_id, status)`);
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

type Staff = NonNullable<Awaited<ReturnType<typeof loadStaffOrUnauthorized>>>;
type Fm = Staff & { gymId: number };

async function loadFm(req: Request, res: Response): Promise<Fm | null> {
  const me = await loadStaffOrUnauthorized(req, res);
  if (!me) return null;
  if (me.staffCategory !== "fitness_manager") {
    res.status(403).json({ error: "This section is only for Fitness Manager accounts." });
    return null;
  }
  if (me.gymId === null) {
    res.status(403).json({ error: "A branch must be assigned to this staff account." });
    return null;
  }
  return me as Fm;
}

const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(next);
};

const idParam = (raw: unknown) => {
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

/** Active trainer-team rows at a branch with this month's PT figures. */
async function teamRows(gymId: number, month: string, today: string) {
  await Promise.all([ensureKioskTables(), ensureGtDeskSchema()]);
  const { rows } = await pool.query<{
    id: number; name: string; category: string; mobile: string | null;
    targetInr: number | null; salesInr: number; activeClients: number; newClients: number;
    sessions: number; assessments: number; interactions: number; checkedInToday: boolean;
  }>(
    `SELECT s.id, s.name, s.staff_category AS category, s.whatsapp_mobile AS mobile,
            t.target_inr AS "targetInr",
            COALESCE((SELECT SUM(m.amount_paid_inr) FROM pt_memberships m
               WHERE m.staff_id = s.id AND m.payment_status = 'paid' AND m.start_date LIKE $2 || '%'), 0)::int AS "salesInr",
            (SELECT count(*)::int FROM pt_memberships m WHERE m.staff_id = s.id
               AND m.start_date <= $3 AND (m.end_date IS NULL OR m.end_date = '' OR m.end_date >= $3)) AS "activeClients",
            (SELECT count(*)::int FROM pt_memberships m WHERE m.staff_id = s.id AND m.start_date LIKE $2 || '%') AS "newClients",
            (SELECT count(*)::int FROM pt_attendance a JOIN pt_memberships m ON m.id = a.membership_id
               WHERE m.staff_id = s.id AND a.date LIKE $2 || '%') AS sessions,
            (SELECT count(*)::int FROM member_physical_assessments pa WHERE pa.staff_id = s.id AND pa.assessed_on LIKE $2 || '%') AS assessments,
            (SELECT count(*)::int FROM gt_interactions g WHERE g.staff_id = s.id AND g.kind <> 'floor_check'
               AND ${IST_DAY("g.created_at")} LIKE $2 || '%') AS interactions,
            (EXISTS (SELECT 1 FROM kiosk_staff_attendance k WHERE k.staff_id = s.id AND ${IST_DAY("k.checked_in_at")} = $3)
             OR EXISTS (SELECT 1 FROM biometric_staff_events b WHERE b.staff_id = s.id AND ${IST_DAY("b.occurred_at")} = $3)) AS "checkedInToday"
       FROM staff s
       LEFT JOIN trainer_targets t ON t.staff_id = s.id AND t.month = $2
      WHERE s.gym_id = $1 AND s.is_active AND s.archived_at IS NULL
        AND s.staff_category = ANY($4::text[])
      ORDER BY s.name`,
    [gymId, month, today, [...FM_TEAM_CATEGORIES]],
  );
  return rows.map((r) => ({
    ...r,
    targetInr: r.targetInr === null ? null : Number(r.targetInr),
    pct: r.targetInr ? Math.round((r.salesInr / Number(r.targetInr)) * 100) : null,
  }));
}

// ---------- Overview ----------

router.get("/staff/fm/overview", wrap(async (req, res) => {
  const me = await loadFm(req, res);
  if (!me) return;
  await Promise.all([ensureTeamTasksSchema(), ensureMemberServicesSchema()]);
  const today = istToday();
  const month = today.slice(0, 7);
  const last = prevMonth(month);
  const team = await teamRows(me.gymId, month, today);
  const ids = team.map((t) => t.id);
  const [branch, rating, tasks, leaves] = await Promise.all([
    pool.query(
      `SELECT
         (SELECT count(DISTINCT COALESCE(NULLIF(mobile, ''), member_name))::int FROM pt_memberships WHERE gym_id = $1 AND start_date LIKE $2 || '%') AS "newClients",
         (SELECT count(DISTINCT COALESCE(NULLIF(mobile, ''), member_name))::int FROM pt_memberships WHERE gym_id = $1 AND start_date LIKE $3 || '%') AS "newClientsLast",
         (SELECT count(*)::int FROM pt_memberships WHERE gym_id = $1 AND payment_status = 'paid' AND start_date LIKE $2 || '%') AS "ptPackages",
         (SELECT count(*)::int FROM pt_attendance a JOIN pt_memberships m ON m.id = a.membership_id WHERE m.gym_id = $1 AND a.date LIKE $2 || '%') AS "ptSessions",
         (SELECT count(*)::int FROM member_physical_assessments WHERE gym_id = $1 AND assessed_on LIKE $2 || '%') AS assessments`,
      [me.gymId, month, last],
    ),
    pool.query(
      `SELECT ROUND(AVG(rating)::numeric, 1)::float8 AS avg, count(*)::int AS total,
              ROUND((AVG(rating) FILTER (WHERE ${IST_DAY("created_at")} LIKE $2 || '%'))::numeric, 1)::float8 AS "monthAvg",
              ROUND((AVG(rating) FILTER (WHERE ${IST_DAY("created_at")} < $2 || '-01'))::numeric, 1)::float8 AS "priorAvg"
         FROM branch_reviews
        WHERE gym_id = $1 AND NOT is_sample AND is_published
          AND COALESCE(moderation_status, 'approved') <> 'rejected'`,
      [me.gymId, month],
    ),
    pool.query(
      `SELECT count(*) FILTER (WHERE status IN ('assigned','in_progress','rework'))::int AS open,
              count(*) FILTER (WHERE status = 'submitted')::int AS "awaitingApproval",
              count(*) FILTER (WHERE status IN ('assigned','in_progress','rework') AND due_date < $2::date)::int AS overdue
         FROM staff_team_tasks WHERE gym_id = $1`,
      [me.gymId, today],
    ),
    ids.length
      ? pool.query(`SELECT count(*)::int AS pending FROM staff_leave_requests WHERE staff_id = ANY($1::int[]) AND status = 'pending'`, [ids])
      : Promise.resolve({ rows: [{ pending: 0 }] }),
  ]);
  const b = branch.rows[0];
  const r = rating.rows[0];
  const withTarget = team.filter((t) => t.targetInr !== null);
  const targetInr = withTarget.length ? withTarget.reduce((s, t) => s + (t.targetInr ?? 0), 0) : null;
  const achievedInr = team.reduce((s, t) => s + t.salesInr, 0);
  const activeToday = team.filter((t) => t.checkedInToday).length;
  res.json({
    today,
    month,
    target: {
      targetInr,
      achievedInr,
      pct: targetInr ? Math.round((achievedInr / targetInr) * 100) : null,
      trainersWithTarget: withTarget.length,
    },
    team: {
      total: team.length,
      activeToday,
      activePct: team.length ? Math.round((activeToday / team.length) * 100) : null,
    },
    newClients: {
      month: b.newClients,
      lastMonth: b.newClientsLast,
      changePct: b.newClientsLast > 0 ? Math.round(((b.newClients - b.newClientsLast) / b.newClientsLast) * 100) : null,
    },
    trainers: [...team]
      .sort((x, y) => (y.pct ?? -1) - (x.pct ?? -1) || y.salesInr - x.salesInr)
      .slice(0, 5)
      .map((t) => ({ id: t.id, name: t.name, category: t.category, pct: t.pct, salesInr: t.salesInr, targetInr: t.targetInr })),
    highlights: { ptPackages: b.ptPackages, ptSessions: b.ptSessions, assessments: b.assessments },
    rating: {
      avg: r.avg,
      total: r.total,
      change: r.monthAvg !== null && r.priorAvg !== null ? Math.round((r.monthAvg - r.priorAvg) * 10) / 10 : null,
    },
    tasks: tasks.rows[0],
    pendingLeaves: leaves.rows[0]?.pending ?? 0,
  });
}));

// ---------- Trainers, targets & performance ----------

router.get("/staff/fm/trainers", wrap(async (req, res) => {
  const me = await loadFm(req, res);
  if (!me) return;
  const today = istToday();
  const month = today.slice(0, 7);
  res.json({ month, rows: await teamRows(me.gymId, month, today) });
}));

const targetBody = z.object({ targetInr: z.number().int().min(0).max(100_000_000) }).strict();

router.put("/staff/fm/trainers/:id/target", wrap(async (req, res) => {
  const me = await loadFm(req, res);
  if (!me) return;
  const id = idParam(req.params.id);
  const parsed = targetBody.safeParse(req.body);
  if (!id || !parsed.success) { res.status(400).json({ error: "Enter a valid monthly target in rupees." }); return; }
  const { rows } = await pool.query(
    `SELECT id FROM staff WHERE id = $1 AND gym_id = $2 AND is_active AND archived_at IS NULL AND staff_category = ANY($3::text[])`,
    [id, me.gymId, [...FM_TEAM_CATEGORIES]],
  );
  if (!rows[0]) { res.status(404).json({ error: "This trainer is not in your branch team." }); return; }
  const month = istToday().slice(0, 7);
  await pool.query(
    `INSERT INTO trainer_targets (staff_id, month, target_inr) VALUES ($1, $2, $3)
     ON CONFLICT (staff_id, month) DO UPDATE SET target_inr = EXCLUDED.target_inr`,
    [id, month, parsed.data.targetInr],
  );
  void notifyStaff(id, "PT target updated", `${me.name} set your ${month} PT target to ₹${parsed.data.targetInr.toLocaleString("en-IN")}.`,
    "/staff/pt", `fm-target:${id}:${month}:${parsed.data.targetInr}`).catch(() => undefined);
  res.json({ ok: true });
}));

// ---------- Ratings, workout plans, assessments ----------

router.get("/staff/fm/ratings", wrap(async (req, res) => {
  const me = await loadFm(req, res);
  if (!me) return;
  const { rows } = await pool.query(
    `SELECT id, reviewer_name AS "reviewerName", rating::float8 AS rating, review_text AS text,
            trainer_id IS NOT NULL AND trainer_id <> '' AS "aboutTrainer", created_at AS "createdAt"
       FROM branch_reviews
      WHERE gym_id = $1 AND NOT is_sample AND is_published AND COALESCE(moderation_status, 'approved') <> 'rejected'
      ORDER BY created_at DESC LIMIT 200`,
    [me.gymId],
  );
  const total = rows.length;
  const avg = total ? Math.round((rows.reduce((s, r) => s + Number(r.rating), 0) / total) * 10) / 10 : null;
  const dist = [5, 4, 3, 2, 1].map((star) => ({ star, count: rows.filter((r) => Math.round(Number(r.rating)) === star).length }));
  res.json({ summary: { total, avg, dist }, rows });
}));

router.get("/staff/fm/workout-plans", wrap(async (req, res) => {
  const me = await loadFm(req, res);
  if (!me) return;
  await ensureGtDeskSchema();
  const { rows } = await pool.query(
    `SELECT p.id, p.member_name AS "memberName", p.title, p.goal, p.weeks, p.exercises,
            p.updated_at AS "updatedAt", s.name AS "trainerName"
       FROM gt_workout_plans p JOIN staff s ON s.id = p.staff_id
      WHERE p.gym_id = $1 ORDER BY p.updated_at DESC LIMIT 200`,
    [me.gymId],
  );
  res.json({ rows });
}));

router.get("/staff/fm/assessments", wrap(async (req, res) => {
  const me = await loadFm(req, res);
  if (!me) return;
  await ensureMemberServicesSchema();
  const [done, upcoming] = await Promise.all([
    pool.query(
      `SELECT id, member_name AS "memberName", staff_name AS "trainerName", package_name AS "packageName",
              assessed_on AS "assessedOn"
         FROM member_physical_assessments WHERE gym_id = $1 ORDER BY assessed_on DESC, id DESC LIMIT 100`,
      [me.gymId],
    ),
    pool.query(
      `SELECT a.id, a.member_name AS "memberName", a.service, a.status, a.scheduled_at AS "scheduledAt",
              s.name AS "trainerName"
         FROM member_service_assignments a LEFT JOIN staff s ON s.id = a.staff_id
        WHERE a.gym_id = $1 AND a.service IN ('assessment','bca') AND a.status IN ('pending','confirmed')
        ORDER BY a.scheduled_at NULLS LAST LIMIT 100`,
      [me.gymId],
    ),
  ]);
  res.json({ done: done.rows, upcoming: upcoming.rows });
}));

// ---------- Team tasks (FM side) ----------

const TASK_SELECT = `SELECT t.id, t.title, t.description, t.priority, to_char(t.due_date, 'YYYY-MM-DD') AS "dueDate",
  t.status, t.submit_note AS "submitNote", t.review_note AS "reviewNote",
  t.created_at AS "createdAt", t.started_at AS "startedAt", t.submitted_at AS "submittedAt", t.reviewed_at AS "reviewedAt",
  t.assignee_staff_id AS "assigneeId", a.name AS "assigneeName", a.staff_category AS "assigneeCategory",
  t.created_by_staff_id AS "createdById", c.name AS "createdByName"
  FROM staff_team_tasks t
  LEFT JOIN staff a ON a.id = t.assignee_staff_id
  LEFT JOIN staff c ON c.id = t.created_by_staff_id`;

router.get("/staff/fm/tasks", wrap(async (req, res) => {
  const me = await loadFm(req, res);
  if (!me) return;
  await ensureTeamTasksSchema();
  const [tasks, assignees] = await Promise.all([
    pool.query(`${TASK_SELECT} WHERE t.gym_id = $1 ORDER BY
      CASE t.status WHEN 'submitted' THEN 0 WHEN 'rework' THEN 1 WHEN 'in_progress' THEN 2 WHEN 'assigned' THEN 3 ELSE 4 END,
      t.due_date NULLS LAST, t.created_at DESC LIMIT 300`, [me.gymId]),
    pool.query(
      `SELECT id, name, staff_category AS category FROM staff
        WHERE gym_id = $1 AND is_active AND archived_at IS NULL AND id <> $2 ORDER BY name`,
      [me.gymId, me.id],
    ),
  ]);
  res.json({ today: istToday(), rows: tasks.rows, assignees: assignees.rows });
}));

const taskBody = z.object({
  assigneeStaffId: z.number().int().positive(),
  title: z.string().trim().min(3, "Give the task a short title.").max(160),
  description: z.string().trim().max(2000).default(""),
  priority: z.enum(["low", "normal", "high"]).default("normal"),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
}).strict();

router.post("/staff/fm/tasks", wrap(async (req, res) => {
  const me = await loadFm(req, res);
  if (!me) return;
  await ensureTeamTasksSchema();
  const parsed = taskBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the task details." }); return; }
  const v = parsed.data;
  if (v.dueDate && v.dueDate < istToday()) { res.status(400).json({ error: "The due date can't be in the past." }); return; }
  const { rows: who } = await pool.query(
    `SELECT id FROM staff WHERE id = $1 AND gym_id = $2 AND is_active AND archived_at IS NULL AND id <> $3`,
    [v.assigneeStaffId, me.gymId, me.id],
  );
  if (!who[0]) { res.status(400).json({ error: "Choose a team member from your branch." }); return; }
  const { rows } = await pool.query(
    `INSERT INTO staff_team_tasks (gym_id, created_by_staff_id, assignee_staff_id, title, description, priority, due_date)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [me.gymId, me.id, v.assigneeStaffId, v.title, v.description, v.priority, v.dueDate],
  );
  void notifyStaff(v.assigneeStaffId, "New task assigned", `${me.name}: ${v.title}${v.dueDate ? ` (due ${v.dueDate})` : ""}`,
    "/staff/team-tasks", `team-task:${rows[0].id}:assigned`).catch(() => undefined);
  res.status(201).json({ id: rows[0].id });
}));

const reviewBody = z.object({
  decision: z.enum(["approved", "rework"]),
  note: z.string().trim().max(1000).default(""),
}).strict();

router.post("/staff/fm/tasks/:id/review", wrap(async (req, res) => {
  const me = await loadFm(req, res);
  if (!me) return;
  await ensureTeamTasksSchema();
  const id = idParam(req.params.id);
  const parsed = reviewBody.safeParse(req.body);
  if (!id || !parsed.success) { res.status(400).json({ error: "Choose approve or send back." }); return; }
  if (parsed.data.decision === "rework" && parsed.data.note.length < 3) {
    res.status(400).json({ error: "Say what needs to be redone." });
    return;
  }
  const { rows } = await pool.query(
    `UPDATE staff_team_tasks SET status = $3, review_note = $4, reviewed_at = now(), reviewed_by_staff_id = $5, updated_at = now()
      WHERE id = $1 AND gym_id = $2 AND status = 'submitted'
      RETURNING assignee_staff_id AS "assigneeId", title`,
    [id, me.gymId, parsed.data.decision, parsed.data.note, me.id],
  );
  if (!rows[0]) { res.status(409).json({ error: "Only submitted tasks can be reviewed." }); return; }
  void notifyStaff(rows[0].assigneeId,
    parsed.data.decision === "approved" ? "Task approved" : "Task sent back",
    parsed.data.decision === "approved" ? `${me.name} approved: ${rows[0].title}` : `${me.name}: ${parsed.data.note}`,
    "/staff/team-tasks", `team-task:${id}:${parsed.data.decision}:${Date.now()}`).catch(() => undefined);
  res.json({ ok: true });
}));

router.post("/staff/fm/tasks/:id/cancel", wrap(async (req, res) => {
  const me = await loadFm(req, res);
  if (!me) return;
  await ensureTeamTasksSchema();
  const id = idParam(req.params.id);
  if (!id) { res.status(400).json({ error: "A valid task is required." }); return; }
  const { rows } = await pool.query(
    `UPDATE staff_team_tasks SET status = 'cancelled', updated_at = now()
      WHERE id = $1 AND gym_id = $2 AND status NOT IN ('approved','cancelled') RETURNING id`,
    [id, me.gymId],
  );
  if (!rows[0]) { res.status(409).json({ error: "This task is already closed." }); return; }
  res.json({ ok: true });
}));

// ---------- Team tasks (assignee side, any staff) ----------

router.get("/staff/team-tasks/mine", wrap(async (req, res) => {
  const me = await loadStaffOrUnauthorized(req, res);
  if (!me) return;
  await ensureTeamTasksSchema();
  const { rows } = await pool.query(
    `${TASK_SELECT} WHERE t.assignee_staff_id = $1 AND t.status <> 'cancelled'
      ORDER BY CASE t.status WHEN 'rework' THEN 0 WHEN 'assigned' THEN 1 WHEN 'in_progress' THEN 2 WHEN 'submitted' THEN 3 ELSE 4 END,
      t.due_date NULLS LAST, t.created_at DESC LIMIT 200`,
    [me.id],
  );
  res.json({ today: istToday(), rows });
}));

router.post("/staff/team-tasks/:id/start", wrap(async (req, res) => {
  const me = await loadStaffOrUnauthorized(req, res);
  if (!me) return;
  await ensureTeamTasksSchema();
  const id = idParam(req.params.id);
  if (!id) { res.status(400).json({ error: "A valid task is required." }); return; }
  const { rows } = await pool.query(
    `UPDATE staff_team_tasks SET status = 'in_progress', started_at = COALESCE(started_at, now()), updated_at = now()
      WHERE id = $1 AND assignee_staff_id = $2 AND status IN ('assigned','rework') RETURNING id`,
    [id, me.id],
  );
  if (!rows[0]) { res.status(409).json({ error: "This task can't be started now." }); return; }
  res.json({ ok: true });
}));

const submitBody = z.object({ note: z.string().trim().min(3, "Write what you did.").max(1000) }).strict();

router.post("/staff/team-tasks/:id/submit", wrap(async (req, res) => {
  const me = await loadStaffOrUnauthorized(req, res);
  if (!me) return;
  await ensureTeamTasksSchema();
  const id = idParam(req.params.id);
  const parsed = submitBody.safeParse(req.body);
  if (!id || !parsed.success) { res.status(400).json({ error: parsed.success ? "A valid task is required." : parsed.error.issues[0]?.message }); return; }
  const { rows } = await pool.query(
    `UPDATE staff_team_tasks SET status = 'submitted', submit_note = $3, submitted_at = now(), updated_at = now()
      WHERE id = $1 AND assignee_staff_id = $2 AND status IN ('assigned','in_progress','rework')
      RETURNING created_by_staff_id AS "createdById", title`,
    [id, me.id, parsed.data.note],
  );
  if (!rows[0]) { res.status(409).json({ error: "This task can't be submitted now." }); return; }
  void notifyStaff(rows[0].createdById, "Task ready for approval", `${me.name} completed: ${rows[0].title}`,
    "/staff/fm/tasks", `team-task:${id}:submitted:${Date.now()}`).catch(() => undefined);
  res.json({ ok: true });
}));

// ---------- Team HR ----------

router.get("/staff/fm/hr/leaves", wrap(async (req, res) => {
  const me = await loadFm(req, res);
  if (!me) return;
  const { rows } = await pool.query(
    `SELECT l.id, l.staff_id AS "staffId", s.name AS "staffName", s.staff_category AS category,
            to_char(l.leave_date, 'YYYY-MM-DD') AS "leaveDate", l.reason, l.status, l.reviewer_note AS "reviewerNote",
            l.created_at AS "createdAt", l.reviewed_at AS "reviewedAt"
       FROM staff_leave_requests l JOIN staff s ON s.id = l.staff_id
      WHERE s.gym_id = $1 AND s.staff_category = ANY($2::text[])
      ORDER BY (l.status = 'pending') DESC, l.leave_date DESC LIMIT 200`,
    [me.gymId, [...FM_TEAM_CATEGORIES]],
  );
  res.json({ rows });
}));

const leaveReview = z.object({
  status: z.enum(["approved", "rejected"]),
  reviewerNote: z.string().trim().max(500).default(""),
}).strict();

router.post("/staff/fm/hr/leaves/:id/review", wrap(async (req, res) => {
  const me = await loadFm(req, res);
  if (!me) return;
  const id = idParam(req.params.id);
  const parsed = leaveReview.safeParse(req.body);
  if (!id || !parsed.success) { res.status(400).json({ error: "Choose approve or reject." }); return; }
  if (parsed.data.status === "rejected" && parsed.data.reviewerNote.length < 3) {
    res.status(400).json({ error: "Add a short note explaining why this request was rejected." });
    return;
  }
  const { rows } = await pool.query(
    `UPDATE staff_leave_requests l SET status = $3, reviewer_note = NULLIF($4, ''), reviewed_by_staff_id = $5, reviewed_at = now()
       FROM staff s
      WHERE l.id = $1 AND s.id = l.staff_id AND s.gym_id = $2 AND s.staff_category = ANY($6::text[])
        AND l.status = 'pending' AND l.staff_id <> $5
      RETURNING l.staff_id AS "staffId", to_char(l.leave_date, 'YYYY-MM-DD') AS "leaveDate"`,
    [id, me.gymId, parsed.data.status, parsed.data.reviewerNote, me.id, [...FM_TEAM_CATEGORIES]],
  );
  if (!rows[0]) { res.status(409).json({ error: "This leave request was already reviewed or is not in your team." }); return; }
  const approved = parsed.data.status === "approved";
  void notifyStaff(rows[0].staffId, approved ? "Leave request approved" : "Leave request rejected",
    approved ? `Your leave on ${rows[0].leaveDate} has been approved.` : `Your leave on ${rows[0].leaveDate} was rejected. ${parsed.data.reviewerNote}`.trim(),
    "/staff/hrms", `leave:${id}:${parsed.data.status}`).catch(() => undefined);
  res.json({ ok: true });
}));

router.get("/staff/fm/hr/attendance", wrap(async (req, res) => {
  const me = await loadFm(req, res);
  if (!me) return;
  await ensureKioskTables();
  const date = typeof req.query.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : istToday();
  const { rows } = await pool.query(
    `WITH team AS (
       SELECT id, name, staff_category AS category FROM staff
        WHERE gym_id = $1 AND is_active AND archived_at IS NULL AND staff_category = ANY($3::text[])
     ), punches AS (
       SELECT b.staff_id, b.occurred_at AS at, NULLIF(b.direction, '') AS dir FROM biometric_staff_events b
        WHERE b.staff_id IN (SELECT id FROM team) AND ${IST_DAY("b.occurred_at")} = $2
       UNION ALL
       SELECT k.staff_id, k.checked_in_at, 'in' FROM kiosk_staff_attendance k
        WHERE k.staff_id IN (SELECT id FROM team) AND ${IST_DAY("k.checked_in_at")} = $2
       UNION ALL
       SELECT k.staff_id, k.checked_out_at, 'out' FROM kiosk_staff_attendance k
        WHERE k.staff_id IN (SELECT id FROM team) AND k.checked_out_at IS NOT NULL AND ${IST_DAY("k.checked_out_at")} = $2
     )
     SELECT t.id, t.name, t.category,
            min(p.at) FILTER (WHERE p.dir IS DISTINCT FROM 'out') AS "checkIn",
            max(p.at) FILTER (WHERE p.dir = 'out') AS "checkOut",
            EXISTS (SELECT 1 FROM staff_leave_requests l WHERE l.staff_id = t.id AND l.status = 'approved' AND l.leave_date = $2::date) AS "onLeave"
       FROM team t LEFT JOIN punches p ON p.staff_id = t.id
      GROUP BY t.id, t.name, t.category ORDER BY t.name`,
    [me.gymId, date, [...FM_TEAM_CATEGORIES]],
  );
  res.json({ date, rows });
}));

export default router;
