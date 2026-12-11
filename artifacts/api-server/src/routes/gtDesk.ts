import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { pool } from "@workspace/db";
import { loadStaffOrUnauthorized } from "../lib/staffAuth";
import { ensureMemberServicesSchema } from "../lib/memberServices";

/**
 * General Trainer (GT) desk for the mobile studio app: member assistance log,
 * follow-ups, workout plans, floor & equipment checks and the branch's member
 * reviews (a GT can take a review as a task — first taker wins).
 * Only staff in the `general_trainer` category can use these endpoints, and
 * every read/write is keyed on the session's own staff id and branch.
 */
const router = Router();

/** Monthly member-interaction goal for every GT (code default). */
export const GT_MONTHLY_INTERACTION_TARGET = 100;

const istToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const IST_DAY = (col: string) => `to_char(${col} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`;

let schemaReady: Promise<void> | null = null;
export function ensureGtDeskSchema(): Promise<void> {
  schemaReady ??= (async () => {
    await pool.query(`CREATE TABLE IF NOT EXISTS gt_interactions (
      id serial PRIMARY KEY,
      staff_id integer NOT NULL,
      gym_id integer,
      kind text NOT NULL,
      member_name text NOT NULL DEFAULT '',
      member_mobile text NOT NULL DEFAULT '',
      title text NOT NULL DEFAULT '',
      note text NOT NULL DEFAULT '',
      follow_up_date date,
      follow_up_done_at timestamptz,
      follow_up_note text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS gt_interactions_staff_idx ON gt_interactions(staff_id, created_at DESC)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS gt_workout_plans (
      id serial PRIMARY KEY,
      staff_id integer NOT NULL,
      gym_id integer,
      member_name text NOT NULL,
      member_mobile text NOT NULL DEFAULT '',
      title text NOT NULL,
      goal text NOT NULL DEFAULT '',
      weeks integer NOT NULL DEFAULT 4,
      exercises text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS gt_workout_plans_staff_idx ON gt_workout_plans(staff_id, updated_at DESC)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS gt_floor_checks (
      id serial PRIMARY KEY,
      staff_id integer NOT NULL,
      gym_id integer,
      check_date date NOT NULL,
      items jsonb NOT NULL DEFAULT '[]',
      issues integer NOT NULL DEFAULT 0,
      notes text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (staff_id, check_date)
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS gt_review_tasks (
      id serial PRIMARY KEY,
      review_id integer NOT NULL UNIQUE,
      staff_id integer NOT NULL,
      gym_id integer,
      status text NOT NULL DEFAULT 'open',
      note text NOT NULL DEFAULT '',
      taken_at timestamptz NOT NULL DEFAULT now(),
      resolved_at timestamptz
    )`);
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

type Gt = NonNullable<Awaited<ReturnType<typeof loadStaffOrUnauthorized>>>;

async function loadGt(req: Request, res: Response): Promise<Gt | null> {
  const me = await loadStaffOrUnauthorized(req, res);
  if (!me) return null;
  if (me.staffCategory !== "general_trainer") {
    res.status(403).json({ error: "This section is only for General Trainer accounts." });
    return null;
  }
  await ensureGtDeskSchema();
  return me;
}

const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(next);
};

const mobileField = z.string().trim().transform((v) => v.replace(/\D/g, "").slice(-10)).refine((v) => v === "" || v.length === 10, "Mobile number must be 10 digits.");
const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date.");

const FLOOR_ITEMS = [
  "Cardio machines working",
  "Strength machines & cables",
  "Free weights racked",
  "Floor clean & dry",
  "Mirrors & lights",
  "Water & first-aid kit",
  "AC / ventilation",
  "Music & speakers",
] as const;

// ---------- Overview ----------

router.get("/staff/gt/overview", wrap(async (req, res) => {
  const me = await loadGt(req, res);
  if (!me) return;
  await ensureMemberServicesSchema();
  const today = istToday();
  const month = today.slice(0, 7);
  const [counts, assisted7, plans7, appts, floor, reviews, recent] = await Promise.all([
    pool.query(
      `SELECT
         (SELECT count(*)::int FROM gt_interactions WHERE staff_id = $1 AND kind <> 'floor_check' AND ${IST_DAY("created_at")} LIKE $2 || '%') AS "monthInteractions",
         (SELECT count(*)::int FROM member_service_assignments WHERE staff_id = $1 AND status = 'completed'
            AND ${IST_DAY("COALESCE(completed_at, updated_at)")} LIKE $2 || '%') AS "monthAppointments",
         (SELECT count(*)::int FROM gt_interactions WHERE staff_id = $1 AND follow_up_date IS NOT NULL
            AND follow_up_done_at IS NULL AND follow_up_date <= $3::date) AS "followUpsDue",
         (SELECT count(*)::int FROM gt_interactions WHERE staff_id = $1 AND follow_up_date IS NOT NULL
            AND follow_up_done_at IS NULL) AS "followUpsOpen",
         (SELECT count(*)::int FROM gt_review_tasks WHERE staff_id = $1 AND status = 'open') AS "openReviewTasks"`,
      [me.id, month, today],
    ),
    pool.query(
      `SELECT d::date::text AS date,
              (SELECT count(*)::int FROM gt_interactions WHERE staff_id = $1 AND kind NOT IN ('workout_plan','floor_check')
                 AND ${IST_DAY("created_at")} = d::date::text) AS n
         FROM generate_series($2::date - 6, $2::date, interval '1 day') d ORDER BY d`,
      [me.id, today],
    ),
    pool.query(
      `SELECT d::date::text AS date,
              (SELECT count(*)::int FROM gt_interactions WHERE staff_id = $1 AND kind = 'workout_plan'
                 AND ${IST_DAY("created_at")} = d::date::text) AS n
         FROM generate_series($2::date - 13, $2::date, interval '1 day') d ORDER BY d`,
      [me.id, today],
    ),
    pool.query(
      `SELECT service, count(*)::int AS n FROM member_service_assignments
        WHERE staff_id = $1 AND status IN ('pending','confirmed') GROUP BY service`,
      [me.id],
    ),
    pool.query(`SELECT issues, updated_at AS "updatedAt" FROM gt_floor_checks WHERE staff_id = $1 AND check_date = $2::date`, [me.id, today]),
    me.gymId === null
      ? Promise.resolve({ rows: [{ total: 0, avg: null, untaken: 0 }] })
      : pool.query(
        `SELECT count(*)::int AS total, round(avg(r.rating)::numeric, 1)::float8 AS avg,
                count(*) FILTER (WHERE t.id IS NULL AND r.created_at >= now() - interval '30 days')::int AS untaken
           FROM branch_reviews r LEFT JOIN gt_review_tasks t ON t.review_id = r.id
          WHERE r.gym_id = $1 AND r.author_user_id IS NOT NULL AND r.is_sample = false`,
        [me.gymId],
      ),
    pool.query(
      `SELECT id, kind, member_name AS "memberName", title, created_at AS "createdAt"
         FROM gt_interactions WHERE staff_id = $1 ORDER BY created_at DESC LIMIT 6`,
      [me.id],
    ),
  ]);
  const c = counts.rows[0];
  const done = c.monthInteractions + c.monthAppointments;
  const byService = Object.fromEntries(appts.rows.map((r: { service: string; n: number }) => [r.service, r.n]));
  const a7 = assisted7.rows.map((r: { n: number }) => r.n);
  const p14 = plans7.rows.map((r: { n: number }) => r.n);
  res.json({
    today,
    target: { goal: GT_MONTHLY_INTERACTION_TARGET, done, pct: Math.min(999, Math.round((done / GT_MONTHLY_INTERACTION_TARGET) * 100)) },
    assisted: { today: a7[6] ?? 0, yesterday: a7[5] ?? 0, last7: a7 },
    plans: { thisWeek: p14.slice(7).reduce((t: number, n: number) => t + n, 0), lastWeek: p14.slice(0, 7).reduce((t: number, n: number) => t + n, 0), last7: p14.slice(7) },
    followUpsDue: c.followUpsDue,
    followUpsOpen: c.followUpsOpen,
    openReviewTasks: c.openReviewTasks,
    appointments: {
      open: Object.values(byService).reduce((t: number, n) => t + (n as number), 0),
      assessment: byService.assessment ?? 0,
      bca: byService.bca ?? 0,
    },
    floorCheck: floor.rows[0] ? { done: true, issues: floor.rows[0].issues, updatedAt: floor.rows[0].updatedAt } : { done: false, issues: 0, updatedAt: null },
    reviews: { total: reviews.rows[0].total, avg: reviews.rows[0].avg, untaken: reviews.rows[0].untaken },
    recent: recent.rows,
  });
}));

// ---------- Member assistance & follow-ups ----------

const interactionInput = z.object({
  kind: z.enum(["assist", "assessment", "bca"]).default("assist"),
  memberName: z.string().trim().min(2, "Enter the member's name.").max(120),
  memberMobile: mobileField.default(""),
  title: z.string().trim().min(2, "Say what you helped with.").max(160),
  note: z.string().trim().max(1000).default(""),
  followUpDate: dateField.nullable().optional(),
}).strict();

router.get("/staff/gt/interactions", wrap(async (req, res) => {
  const me = await loadGt(req, res);
  if (!me) return;
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 120);
  const { rows } = await pool.query(
    `SELECT id, kind, member_name AS "memberName", member_mobile AS "memberMobile", title, note,
            to_char(follow_up_date, 'YYYY-MM-DD') AS "followUpDate", follow_up_done_at AS "followUpDoneAt", created_at AS "createdAt"
       FROM gt_interactions WHERE staff_id = $1 AND created_at >= now() - ($2::int || ' days')::interval
      ORDER BY created_at DESC LIMIT 300`,
    [me.id, days],
  );
  res.json({ rows });
}));

router.post("/staff/gt/interactions", wrap(async (req, res) => {
  const me = await loadGt(req, res);
  if (!me) return;
  const parsed = interactionInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the details." }); return; }
  const v = parsed.data;
  if (v.followUpDate && v.followUpDate < istToday()) { res.status(400).json({ error: "Follow-up date can't be in the past." }); return; }
  const { rows } = await pool.query(
    `INSERT INTO gt_interactions (staff_id, gym_id, kind, member_name, member_mobile, title, note, follow_up_date)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [me.id, me.gymId, v.kind, v.memberName, v.memberMobile, v.title, v.note, v.followUpDate ?? null],
  );
  res.status(201).json({ id: rows[0].id });
}));

router.get("/staff/gt/follow-ups", wrap(async (req, res) => {
  const me = await loadGt(req, res);
  if (!me) return;
  const { rows } = await pool.query(
    `SELECT id, member_name AS "memberName", member_mobile AS "memberMobile", title, note,
            to_char(follow_up_date, 'YYYY-MM-DD') AS "followUpDate", follow_up_done_at AS "followUpDoneAt",
            follow_up_note AS "followUpNote", created_at AS "createdAt"
       FROM gt_interactions WHERE staff_id = $1 AND follow_up_date IS NOT NULL
        AND (follow_up_done_at IS NULL OR follow_up_done_at >= now() - interval '14 days')
      ORDER BY (follow_up_done_at IS NOT NULL), follow_up_date, id LIMIT 200`,
    [me.id],
  );
  res.json({ rows, today: istToday() });
}));

router.post("/staff/gt/follow-ups/:id/done", wrap(async (req, res) => {
  const me = await loadGt(req, res);
  if (!me) return;
  const id = Number(req.params.id);
  const note = z.string().trim().max(1000).catch("").parse(req.body?.note);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `UPDATE gt_interactions SET follow_up_done_at = now(), follow_up_note = $3
        WHERE id = $1 AND staff_id = $2 AND follow_up_date IS NOT NULL AND follow_up_done_at IS NULL
        RETURNING member_name, member_mobile, title`,
      [id, me.id, note],
    );
    if (!rows[0]) { await client.query("ROLLBACK"); res.status(404).json({ error: "Follow-up not found or already done." }); return; }
    await client.query(
      `INSERT INTO gt_interactions (staff_id, gym_id, kind, member_name, member_mobile, title, note)
       VALUES ($1,$2,'followup',$3,$4,$5,$6)`,
      [me.id, me.gymId, rows[0].member_name, rows[0].member_mobile, `Follow-up: ${rows[0].title}`.slice(0, 160), note],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  res.json({ ok: true });
}));

// ---------- Workout plans ----------

const planInput = z.object({
  memberName: z.string().trim().min(2, "Enter the member's name.").max(120),
  memberMobile: mobileField.default(""),
  title: z.string().trim().min(2, "Give the plan a name.").max(120),
  goal: z.string().trim().max(200).default(""),
  weeks: z.coerce.number().int().min(1, "Weeks must be 1–52.").max(52, "Weeks must be 1–52."),
  exercises: z.string().trim().min(3, "Add the exercises (one per line).").max(4000),
}).strict();

router.get("/staff/gt/workout-plans", wrap(async (req, res) => {
  const me = await loadGt(req, res);
  if (!me) return;
  const { rows } = await pool.query(
    `SELECT id, member_name AS "memberName", member_mobile AS "memberMobile", title, goal, weeks, exercises,
            created_at AS "createdAt", updated_at AS "updatedAt"
       FROM gt_workout_plans WHERE staff_id = $1 ORDER BY updated_at DESC LIMIT 200`,
    [me.id],
  );
  res.json({ rows });
}));

async function savePlan(req: Request, res: Response, id: number | null) {
  const me = await loadGt(req, res);
  if (!me) return;
  const parsed = planInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the plan details." }); return; }
  const v = parsed.data;
  const { rows } = id === null
    ? await pool.query(
      `INSERT INTO gt_workout_plans (staff_id, gym_id, member_name, member_mobile, title, goal, weeks, exercises)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [me.id, me.gymId, v.memberName, v.memberMobile, v.title, v.goal, v.weeks, v.exercises],
    )
    : await pool.query(
      `UPDATE gt_workout_plans SET member_name=$3, member_mobile=$4, title=$5, goal=$6, weeks=$7, exercises=$8, updated_at=now()
        WHERE id = $1 AND staff_id = $2 RETURNING id`,
      [id, me.id, v.memberName, v.memberMobile, v.title, v.goal, v.weeks, v.exercises],
    );
  if (!rows[0]) { res.status(404).json({ error: "Plan not found." }); return; }
  await pool.query(
    `INSERT INTO gt_interactions (staff_id, gym_id, kind, member_name, member_mobile, title, note)
     VALUES ($1,$2,'workout_plan',$3,$4,$5,'')`,
    [me.id, me.gymId, v.memberName, v.memberMobile, `${id === null ? "Plan created" : "Plan updated"}: ${v.title} (${v.weeks} week${v.weeks === 1 ? "" : "s"})`.slice(0, 160)],
  );
  res.status(id === null ? 201 : 200).json({ id: rows[0].id });
}

router.post("/staff/gt/workout-plans", wrap((req, res) => savePlan(req, res, null)));
router.put("/staff/gt/workout-plans/:id", wrap((req, res) => savePlan(req, res, Number(req.params.id) || -1)));

// ---------- Floor & equipment check ----------

const floorInput = z.object({
  items: z.array(z.object({ label: z.enum(FLOOR_ITEMS), ok: z.boolean(), issue: z.string().trim().max(300).default("") }))
    .length(FLOOR_ITEMS.length, "Answer every checklist item."),
  notes: z.string().trim().max(1000).default(""),
}).strict();

router.get("/staff/gt/floor-check", wrap(async (req, res) => {
  const me = await loadGt(req, res);
  if (!me) return;
  const { rows } = await pool.query(
    `SELECT to_char(check_date, 'YYYY-MM-DD') AS date, items, issues, notes, updated_at AS "updatedAt"
       FROM gt_floor_checks WHERE staff_id = $1 ORDER BY check_date DESC LIMIT 14`,
    [me.id],
  );
  const today = istToday();
  res.json({ today, items: FLOOR_ITEMS, todayCheck: rows.find((r: { date: string }) => r.date === today) ?? null, history: rows });
}));

router.put("/staff/gt/floor-check", wrap(async (req, res) => {
  const me = await loadGt(req, res);
  if (!me) return;
  const parsed = floorInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the checklist." }); return; }
  const items = parsed.data.items;
  if (new Set(items.map((i) => i.label)).size !== FLOOR_ITEMS.length) { res.status(400).json({ error: "Answer every checklist item." }); return; }
  const missing = items.find((i) => !i.ok && !i.issue);
  if (missing) { res.status(400).json({ error: `Describe the problem with "${missing.label}".` }); return; }
  const issues = items.filter((i) => !i.ok).length;
  const { rows } = await pool.query(
    `INSERT INTO gt_floor_checks (staff_id, gym_id, check_date, items, issues, notes)
     VALUES ($1,$2,$3::date,$4::jsonb,$5,$6)
     ON CONFLICT (staff_id, check_date) DO UPDATE SET items = EXCLUDED.items, issues = EXCLUDED.issues,
       notes = EXCLUDED.notes, updated_at = now()
     RETURNING (xmax = 0) AS inserted`,
    [me.id, me.gymId, istToday(), JSON.stringify(items), issues, parsed.data.notes],
  );
  if (rows[0]?.inserted) {
    await pool.query(
      `INSERT INTO gt_interactions (staff_id, gym_id, kind, title) VALUES ($1,$2,'floor_check',$3)`,
      [me.id, me.gymId, issues ? `Floor check: ${issues} issue${issues === 1 ? "" : "s"} reported` : "Floor check: all OK"],
    );
  }
  res.json({ ok: true, issues });
}));

// ---------- Member reviews as tasks ----------

router.get("/staff/gt/reviews", wrap(async (req, res) => {
  const me = await loadGt(req, res);
  if (!me) return;
  if (me.gymId === null) { res.json({ rows: [], summary: { total: 0, avg: null } }); return; }
  const { rows } = await pool.query(
    `SELECT r.id, r.reviewer_name AS "reviewerName", r.rating::float8 AS rating, r.review_text AS text,
            r.trainer_id IS NOT NULL AS "aboutTrainer", r.created_at AS "createdAt",
            t.id AS "taskId", t.staff_id AS "takenById", s.name AS "takenByName", t.status AS "taskStatus",
            t.note AS "taskNote", t.taken_at AS "takenAt", t.resolved_at AS "resolvedAt"
       FROM branch_reviews r
       LEFT JOIN gt_review_tasks t ON t.review_id = r.id
       LEFT JOIN staff s ON s.id = t.staff_id
      WHERE r.gym_id = $1 AND r.author_user_id IS NOT NULL AND r.is_sample = false
      ORDER BY r.created_at DESC LIMIT 200`,
    [me.gymId],
  );
  const total = rows.length;
  const avg = total ? Math.round((rows.reduce((t: number, r: { rating: number }) => t + Number(r.rating), 0) / total) * 10) / 10 : null;
  res.json({ rows: rows.map((r: { takenById: number | null }) => ({ ...r, mine: r.takenById === me.id })), summary: { total, avg } });
}));

router.post("/staff/gt/reviews/:id/take", wrap(async (req, res) => {
  const me = await loadGt(req, res);
  if (!me) return;
  const id = Number(req.params.id);
  const { rows: rv } = await pool.query(
    `SELECT id FROM branch_reviews WHERE id = $1 AND gym_id = $2 AND author_user_id IS NOT NULL AND is_sample = false`,
    [id, me.gymId],
  );
  if (!rv[0]) { res.status(404).json({ error: "Review not found at your branch." }); return; }
  const { rows } = await pool.query(
    `INSERT INTO gt_review_tasks (review_id, staff_id, gym_id) VALUES ($1,$2,$3)
     ON CONFLICT (review_id) DO NOTHING RETURNING id`,
    [id, me.id, me.gymId],
  );
  if (!rows[0]) {
    const { rows: by } = await pool.query(`SELECT s.name FROM gt_review_tasks t JOIN staff s ON s.id = t.staff_id WHERE t.review_id = $1`, [id]);
    res.status(409).json({ error: `${by[0]?.name ?? "Another trainer"} has already taken this review.` });
    return;
  }
  res.status(201).json({ taskId: rows[0].id });
}));

router.post("/staff/gt/review-tasks/:id/resolve", wrap(async (req, res) => {
  const me = await loadGt(req, res);
  if (!me) return;
  const parsed = z.object({ note: z.string().trim().min(3, "Write what you did for this member.").max(1000) }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
  const { rows } = await pool.query(
    `UPDATE gt_review_tasks t SET status = 'resolved', note = $3, resolved_at = now()
       FROM branch_reviews r
      WHERE t.id = $1 AND t.staff_id = $2 AND t.status = 'open' AND r.id = t.review_id
      RETURNING r.reviewer_name, r.rating`,
    [Number(req.params.id), me.id, parsed.data.note],
  );
  if (!rows[0]) { res.status(404).json({ error: "Task not found or already resolved." }); return; }
  await pool.query(
    `INSERT INTO gt_interactions (staff_id, gym_id, kind, member_name, title, note) VALUES ($1,$2,'review',$3,$4,$5)`,
    [me.id, me.gymId, rows[0].reviewer_name, `Resolved ${Number(rows[0].rating)}★ review`, parsed.data.note],
  );
  res.json({ ok: true });
}));

export default router;
