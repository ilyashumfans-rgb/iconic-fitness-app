import { Router, type Request, type Response } from "express";
import { pool } from "@workspace/db";
import { z } from "zod/v4";

import { loadStaffOrUnauthorized } from "../lib/staffAuth";
import { actOnMemberService, ensureMemberServicesSchema, memberServiceAction } from "../lib/memberServices";
import { GtOnboardingError } from "../lib/gtOnboarding";

/**
 * Dietician desk (staff category `dietician`), limited to the dietician's own branch and own clients.
 * - Clients: a member the dietician coaches (goal, programme, start / target / current weight).
 *   Members the branch desk books for a Dietician appointment become clients automatically.
 * - Appointments: desk-booked consultations (diet_appointments) + branch-assigned "Dietician"
 *   member-service appointments, shown together.
 * - Diet plans are issued into member_diet_plans, so members see them in their app.
 * - Progress check-ins (weight, body fat, plan adherence) drive the client's goal status.
 * - Meal library: reusable meals / day plans per branch.
 */
const router = Router();

export const DIET_GOALS = ["weight_management", "muscle_gain", "general_wellness", "performance", "medical"] as const;
const PROGRESS = ["on_track", "improving", "needs_focus"] as const;
const MODES = ["in_person", "online", "call"] as const;
const MEAL_TIMES = ["breakfast", "mid_morning", "lunch", "evening_snack", "dinner", "full_day"] as const;

let ensured: Promise<void> | null = null;
function ensureDietTables(): Promise<void> {
  ensured ??= (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS diet_clients (
        id serial PRIMARY KEY,
        gym_id integer NOT NULL,
        staff_id integer NOT NULL,
        member_name text NOT NULL,
        mobile text NOT NULL,
        goal text NOT NULL DEFAULT 'general_wellness',
        program text NOT NULL DEFAULT '',
        start_weight real,
        target_weight real,
        current_weight real,
        height_cm real,
        progress_status text NOT NULL DEFAULT 'improving',
        goal_achieved_at timestamptz,
        is_active boolean NOT NULL DEFAULT true,
        notes text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS diet_clients_gym_mobile_unique ON diet_clients (gym_id, mobile);
      CREATE INDEX IF NOT EXISTS diet_clients_staff_idx ON diet_clients (staff_id, is_active);
      CREATE TABLE IF NOT EXISTS diet_progress (
        id serial PRIMARY KEY,
        client_id integer NOT NULL,
        staff_id integer NOT NULL,
        recorded_on date NOT NULL,
        weight_kg real,
        body_fat_pct real,
        adherence_pct integer,
        note text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS diet_progress_client_idx ON diet_progress (client_id, recorded_on DESC);
      CREATE TABLE IF NOT EXISTS diet_appointments (
        id serial PRIMARY KEY,
        gym_id integer NOT NULL,
        staff_id integer NOT NULL,
        client_id integer NOT NULL,
        scheduled_at timestamptz NOT NULL,
        mode text NOT NULL DEFAULT 'in_person',
        status text NOT NULL DEFAULT 'scheduled',
        notes text NOT NULL DEFAULT '',
        outcome_note text NOT NULL DEFAULT '',
        cancel_reason text NOT NULL DEFAULT '',
        completed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS diet_appointments_staff_idx ON diet_appointments (staff_id, scheduled_at);
      CREATE TABLE IF NOT EXISTS diet_meals (
        id serial PRIMARY KEY,
        gym_id integer NOT NULL,
        staff_id integer NOT NULL,
        name text NOT NULL,
        goal text NOT NULL DEFAULT 'general_wellness',
        meal_time text NOT NULL DEFAULT 'full_day',
        calories integer,
        protein_g integer,
        content text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS diet_meals_gym_idx ON diet_meals (gym_id);
    `);
  })().catch((error) => {
    ensured = null;
    throw error;
  });
  return ensured;
}

type Dietician = { id: number; name: string; gymId: number; gymName: string | null };

async function requireDietician(req: Request, res: Response): Promise<Dietician | null> {
  await ensureDietTables();
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return null;
  if (staff.staffCategory !== "dietician") {
    res.status(403).json({ error: "The dietician desk is only for dietician accounts." });
    return null;
  }
  if (!staff.gymId) {
    res.status(409).json({ error: "Your account has no branch yet. Ask your admin to assign one." });
    return null;
  }
  return { id: staff.id, name: staff.name, gymId: staff.gymId, gymName: staff.gymName };
}

const idParam = z.coerce.number().int().positive();
const text = (max: number) => z.string().trim().max(max);
const weight = z.number().min(20).max(350).nullable().optional();
const last10 = (mobile: string) => mobile.replace(/\D/g, "").slice(-10);

function istToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}
function monthBefore(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}
function trend(now: number, prev: number): number | null {
  return prev > 0 ? Math.round(((now - prev) / prev) * 100) : null;
}

/** Members the branch desk booked with this dietician become clients (never re-adds an existing branch client). */
async function syncAssignedClients(d: Dietician): Promise<void> {
  await ensureMemberServicesSchema();
  await pool.query(
    `INSERT INTO diet_clients (gym_id, staff_id, member_name, mobile)
     SELECT DISTINCT ON (right(regexp_replace(a.mobile, '\\D', '', 'g'), 10))
            a.gym_id, a.staff_id, a.member_name, right(regexp_replace(a.mobile, '\\D', '', 'g'), 10)
     FROM member_service_assignments a
     WHERE a.service = 'dietician' AND a.staff_id = $1 AND a.gym_id = $2 AND a.status <> 'cancelled'
       AND length(regexp_replace(a.mobile, '\\D', '', 'g')) >= 10
     ORDER BY right(regexp_replace(a.mobile, '\\D', '', 'g'), 10), a.created_at DESC
     ON CONFLICT (gym_id, mobile) DO NOTHING`,
    [d.id, d.gymId],
  );
}

const CLIENT_SELECT = `
  SELECT c.id, c.member_name AS "memberName", c.mobile, c.goal, c.program,
         c.start_weight AS "startWeight", c.target_weight AS "targetWeight", c.current_weight AS "currentWeight",
         c.height_cm AS "heightCm", c.progress_status AS "progressStatus", c.goal_achieved_at AS "goalAchievedAt",
         c.is_active AS "isActive", c.notes, c.created_at AS "createdAt", c.updated_at AS "updatedAt",
         (SELECT p.adherence_pct FROM diet_progress p WHERE p.client_id = c.id AND p.adherence_pct IS NOT NULL
            ORDER BY p.recorded_on DESC, p.id DESC LIMIT 1) AS "lastAdherence",
         (SELECT to_char(max(p.recorded_on), 'YYYY-MM-DD') FROM diet_progress p WHERE p.client_id = c.id) AS "lastCheckIn",
         (SELECT count(*)::int FROM member_diet_plans dp WHERE dp.staff_id = c.staff_id
            AND right(regexp_replace(dp.member_phone, '\\D', '', 'g'), 10) = c.mobile) AS "plansIssued",
         (SELECT min(x.at) FROM (
            SELECT a.scheduled_at AS at FROM diet_appointments a
              WHERE a.client_id = c.id AND a.status IN ('scheduled', 'confirmed') AND a.scheduled_at > now()
            UNION ALL
            SELECT m.scheduled_at FROM member_service_assignments m
              WHERE m.service = 'dietician' AND m.staff_id = c.staff_id AND m.status IN ('pending', 'confirmed')
                AND m.scheduled_at > now() AND right(regexp_replace(m.mobile, '\\D', '', 'g'), 10) = c.mobile
          ) x) AS "nextAppointment"
  FROM diet_clients c`;

/** Desk + branch-assigned appointments for one dietician, as one list. */
async function listAppointments(d: Dietician, whereDesk: string, whereAssigned: string, params: unknown[]) {
  await ensureMemberServicesSchema();
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT 'desk' AS origin, a.id, a.client_id AS "clientId", c.member_name AS "memberName", c.mobile,
              c.goal, c.program, a.scheduled_at AS "scheduledAt", a.mode, a.status, a.notes,
              a.outcome_note AS "outcomeNote", a.cancel_reason AS "cancelReason", a.completed_at AS "completedAt"
       FROM diet_appointments a JOIN diet_clients c ON c.id = a.client_id
       WHERE a.staff_id = $1 AND a.gym_id = $2 AND ${whereDesk}
       UNION ALL
       SELECT 'assigned', m.id, c.id, m.member_name, right(regexp_replace(m.mobile, '\\D', '', 'g'), 10),
              COALESCE(c.goal, 'general_wellness'), COALESCE(c.program, ''), m.scheduled_at, 'in_person',
              CASE m.status WHEN 'pending' THEN 'scheduled' ELSE m.status END, m.notes,
              COALESCE((SELECT h->>'note' FROM jsonb_array_elements(m.history) h WHERE h->>'action' = 'complete' LIMIT 1), ''),
              m.cancel_reason, m.completed_at
       FROM member_service_assignments m
       LEFT JOIN diet_clients c ON c.gym_id = m.gym_id AND c.mobile = right(regexp_replace(m.mobile, '\\D', '', 'g'), 10)
       WHERE m.service = 'dietician' AND m.staff_id = $1 AND m.gym_id = $2 AND ${whereAssigned}
     ) x ORDER BY "scheduledAt" ASC LIMIT 500`,
    [d.id, d.gymId, ...params],
  );
  return rows;
}

/* ─────────────────────────── Home ─────────────────────────── */

router.get("/diet/desk/home", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  await syncAssignedClients(d);
  const today = istToday();
  const month = today.slice(0, 7);
  const prevMonth = monthBefore(month);
  const ist = (col: string) => `to_char(${col} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM')`;
  const [clients, consults, plans, adherence, focus, todayAppts, tiles] = await Promise.all([
    pool.query<{ active: number; prev: number; achievers: number; prevAchievers: number; onTrack: number; improving: number; needsFocus: number }>(
      `SELECT count(*) FILTER (WHERE is_active)::int AS active,
              count(*) FILTER (WHERE is_active AND ${ist("created_at")} < $3)::int AS prev,
              count(*) FILTER (WHERE is_active AND goal_achieved_at IS NOT NULL)::int AS achievers,
              count(*) FILTER (WHERE is_active AND goal_achieved_at IS NOT NULL AND ${ist("goal_achieved_at")} < $3)::int AS "prevAchievers",
              count(*) FILTER (WHERE is_active AND progress_status = 'on_track')::int AS "onTrack",
              count(*) FILTER (WHERE is_active AND progress_status = 'improving')::int AS improving,
              count(*) FILTER (WHERE is_active AND progress_status = 'needs_focus')::int AS "needsFocus"
       FROM diet_clients WHERE staff_id = $1 AND gym_id = $2`,
      [d.id, d.gymId, month],
    ),
    pool.query<{ now: number; prev: number }>(
      `SELECT count(*) FILTER (WHERE m = $3)::int AS now, count(*) FILTER (WHERE m = $4)::int AS prev FROM (
         SELECT ${ist("completed_at")} AS m FROM diet_appointments WHERE staff_id = $1 AND gym_id = $2 AND status = 'completed'
         UNION ALL
         SELECT ${ist("completed_at")} FROM member_service_assignments
           WHERE service = 'dietician' AND staff_id = $1 AND gym_id = $2 AND status = 'completed'
       ) x`,
      [d.id, d.gymId, month, prevMonth],
    ),
    pool.query<{ now: number; prev: number }>(
      `SELECT count(*) FILTER (WHERE ${ist("created_at")} = $2)::int AS now,
              count(*) FILTER (WHERE ${ist("created_at")} = $3)::int AS prev
       FROM member_diet_plans WHERE staff_id = $1`,
      [d.id, month, prevMonth],
    ),
    // Plan adherence = average of each active client's latest adherence check-in, this 30 days vs the 30 before.
    pool.query<{ now: number | null; prev: number | null }>(
      `WITH latest AS (
         SELECT DISTINCT ON (p.client_id, p.recorded_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 30)
                p.client_id, p.adherence_pct, p.recorded_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 30 AS recent
         FROM diet_progress p JOIN diet_clients c ON c.id = p.client_id
         WHERE c.staff_id = $1 AND c.gym_id = $2 AND c.is_active AND p.adherence_pct IS NOT NULL
           AND p.recorded_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 60
         ORDER BY p.client_id, p.recorded_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 30, p.recorded_on DESC, p.id DESC)
       SELECT round(avg(adherence_pct) FILTER (WHERE recent))::int AS now,
              round(avg(adherence_pct) FILTER (WHERE NOT recent))::int AS prev FROM latest`,
      [d.id, d.gymId],
    ),
    pool.query<{ goal: string; n: number }>(
      `SELECT goal, count(*)::int AS n FROM diet_clients WHERE staff_id = $1 AND gym_id = $2 AND is_active GROUP BY goal`,
      [d.id, d.gymId],
    ),
    listAppointments(
      d,
      `(a.scheduled_at AT TIME ZONE 'Asia/Kolkata')::date = $3::date AND a.status <> 'cancelled'`,
      `(m.scheduled_at AT TIME ZONE 'Asia/Kolkata')::date = $3::date AND m.status <> 'cancelled'`,
      [today],
    ),
    pool.query<{ upcoming: number; meals: number; checkInsDue: number }>(
      `SELECT
         (SELECT count(*)::int FROM diet_appointments WHERE staff_id = $1 AND gym_id = $2 AND status IN ('scheduled','confirmed') AND scheduled_at > now())
         + (SELECT count(*)::int FROM member_service_assignments WHERE service = 'dietician' AND staff_id = $1 AND gym_id = $2
              AND status IN ('pending','confirmed') AND scheduled_at > now()) AS upcoming,
         (SELECT count(*)::int FROM diet_meals WHERE gym_id = $2) AS meals,
         (SELECT count(*)::int FROM diet_clients c WHERE c.staff_id = $1 AND c.gym_id = $2 AND c.is_active
            AND NOT EXISTS (SELECT 1 FROM diet_progress p WHERE p.client_id = c.id
                            AND p.recorded_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date - 14)) AS "checkInsDue"`,
      [d.id, d.gymId],
    ),
  ]);
  const c = clients.rows[0];
  const focusMap = Object.fromEntries(focus.rows.map((r) => [r.goal, r.n]));
  res.json({
    today,
    month,
    gymName: d.gymName,
    activeClients: { value: c.active, trend: trend(c.active, c.prev) },
    consultations: { value: consults.rows[0].now, trend: trend(consults.rows[0].now, consults.rows[0].prev) },
    plansIssued: { value: plans.rows[0].now, trend: trend(plans.rows[0].now, plans.rows[0].prev) },
    goalAchievers: { value: c.achievers, sharePct: c.active > 0 ? Math.round((c.achievers / c.active) * 100) : null },
    adherence: { value: adherence.rows[0].now, prev: adherence.rows[0].prev },
    goalProgress: { onTrack: c.onTrack, improving: c.improving, needsFocus: c.needsFocus },
    focusAreas: DIET_GOALS.map((g) => ({ goal: g, count: focusMap[g] ?? 0 })),
    todayAppointments: todayAppts,
    tiles: tiles.rows[0],
  });
});

/* ─────────────────────────── Clients ─────────────────────────── */

router.get("/diet/desk/clients", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  await syncAssignedClients(d);
  const { rows } = await pool.query(
    `${CLIENT_SELECT} WHERE c.staff_id = $1 AND c.gym_id = $2
     ORDER BY c.is_active DESC, c.updated_at DESC LIMIT 1000`,
    [d.id, d.gymId],
  );
  res.json(rows);
});

/** Branch member lookup for adding a client (GYMCO directory + YoActiv-backed directory of this branch). */
router.get("/diet/desk/member-search", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 60) : "";
  if (q.length < 2) {
    res.json([]);
    return;
  }
  const digits = q.replace(/\D/g, "");
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (right(normalized_mobile, 10)) name, right(normalized_mobile, 10) AS mobile, status
     FROM branch_member_directory
     WHERE branch_id IN (SELECT unnest(array_remove(ARRAY[yoactiv_branch_id, yoactiv_pt_branch_id], NULL)) FROM gyms WHERE id = $1)
       AND length(normalized_mobile) >= 10
       AND (lower(name) LIKE '%' || lower($2) || '%' OR ($3 <> '' AND normalized_mobile LIKE '%' || $3 || '%'))
     ORDER BY right(normalized_mobile, 10), updated_at DESC
     LIMIT 20`,
    [d.gymId, q, digits.length >= 4 ? digits : ""],
  );
  res.json(rows);
});

const clientBody = z.object({
  memberName: text(120).min(2),
  mobile: z.string().trim().max(20),
  goal: z.enum(DIET_GOALS).default("general_wellness"),
  program: text(120).default(""),
  startWeight: weight,
  targetWeight: weight,
  heightCm: z.number().min(80).max(250).nullable().optional(),
  notes: text(2000).default(""),
});

router.post("/diet/desk/clients", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  const body = clientBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Enter the member's name and a valid 10-digit mobile." });
    return;
  }
  const b = body.data;
  const mobile = last10(b.mobile);
  if (mobile.length !== 10) {
    res.status(400).json({ error: "Enter a valid 10-digit mobile number." });
    return;
  }
  const existing = (await pool.query(`SELECT id, staff_id, is_active FROM diet_clients WHERE gym_id = $1 AND mobile = $2`, [d.gymId, mobile])).rows[0];
  if (existing && existing.staff_id !== d.id && existing.is_active) {
    res.status(409).json({ error: "This member is already a client of another dietician at your branch." });
    return;
  }
  const { rows } = await pool.query(
    `INSERT INTO diet_clients (gym_id, staff_id, member_name, mobile, goal, program, start_weight, target_weight, current_weight, height_cm, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $7, $9, $10)
     ON CONFLICT (gym_id, mobile) DO UPDATE SET staff_id = EXCLUDED.staff_id, member_name = EXCLUDED.member_name,
       goal = EXCLUDED.goal, program = EXCLUDED.program, start_weight = EXCLUDED.start_weight,
       target_weight = EXCLUDED.target_weight, current_weight = COALESCE(EXCLUDED.current_weight, diet_clients.current_weight),
       height_cm = EXCLUDED.height_cm, notes = EXCLUDED.notes, is_active = true, updated_at = now()
     WHERE diet_clients.staff_id = $2 OR NOT diet_clients.is_active
     RETURNING id`,
    [d.gymId, d.id, b.memberName, mobile, b.goal, b.program, b.startWeight ?? null, b.targetWeight ?? null, b.heightCm ?? null, b.notes],
  );
  if (!rows[0]) {
    res.status(409).json({ error: "This member is already a client of another dietician at your branch." });
    return;
  }
  res.status(existing ? 200 : 201).json((await pool.query(`${CLIENT_SELECT} WHERE c.id = $1`, [rows[0].id])).rows[0]);
});

router.patch("/diet/desk/clients/:id", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  const id = idParam.safeParse(req.params.id);
  const body = clientBody
    .omit({ mobile: true })
    .partial()
    .extend({ isActive: z.boolean().optional(), progressStatus: z.enum(PROGRESS).optional(), goalAchieved: z.boolean().optional() })
    .safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json({ error: "Check the client details." });
    return;
  }
  const b = body.data;
  const sets: string[] = [];
  const vals: unknown[] = [id.data, d.id, d.gymId];
  const put = (col: string, v: unknown) => {
    vals.push(v);
    sets.push(`${col} = $${vals.length}`);
  };
  if (b.memberName !== undefined) put("member_name", b.memberName);
  if (b.goal !== undefined) put("goal", b.goal);
  if (b.program !== undefined) put("program", b.program);
  if (b.startWeight !== undefined) put("start_weight", b.startWeight);
  if (b.targetWeight !== undefined) put("target_weight", b.targetWeight);
  if (b.heightCm !== undefined) put("height_cm", b.heightCm);
  if (b.notes !== undefined) put("notes", b.notes);
  if (b.isActive !== undefined) put("is_active", b.isActive);
  if (b.progressStatus !== undefined) put("progress_status", b.progressStatus);
  if (b.goalAchieved !== undefined) sets.push(b.goalAchieved ? `goal_achieved_at = COALESCE(goal_achieved_at, now())` : `goal_achieved_at = NULL`);
  if (!sets.length) {
    res.status(400).json({ error: "Nothing to update." });
    return;
  }
  const { rowCount } = await pool.query(
    `UPDATE diet_clients SET ${sets.join(", ")}, updated_at = now() WHERE id = $1 AND staff_id = $2 AND gym_id = $3`,
    vals,
  );
  if (!rowCount) {
    res.status(404).json({ error: "Client not found." });
    return;
  }
  res.json((await pool.query(`${CLIENT_SELECT} WHERE c.id = $1`, [id.data])).rows[0]);
});

router.get("/diet/desk/clients/:id", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  const id = idParam.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: "Invalid client." });
    return;
  }
  const client = (await pool.query(`${CLIENT_SELECT} WHERE c.id = $1 AND c.staff_id = $2 AND c.gym_id = $3`, [id.data, d.id, d.gymId])).rows[0];
  if (!client) {
    res.status(404).json({ error: "Client not found." });
    return;
  }
  const [progress, plans, appts] = await Promise.all([
    pool.query(
      `SELECT id, to_char(recorded_on, 'YYYY-MM-DD') AS "recordedOn", weight_kg AS "weightKg", body_fat_pct AS "bodyFatPct",
              adherence_pct AS "adherencePct", note FROM diet_progress WHERE client_id = $1 ORDER BY recorded_on DESC, id DESC LIMIT 100`,
      [id.data],
    ),
    pool.query(
      `SELECT id, title, content, created_at AS "createdAt" FROM member_diet_plans
       WHERE staff_id = $1 AND right(regexp_replace(member_phone, '\\D', '', 'g'), 10) = $2 ORDER BY created_at DESC LIMIT 50`,
      [d.id, client.mobile],
    ),
    listAppointments(d, `a.client_id = $3`, `right(regexp_replace(m.mobile, '\\D', '', 'g'), 10) = $4`, [id.data, client.mobile]),
  ]);
  res.json({ client, progress: progress.rows, plans: plans.rows, appointments: appts });
});

/* ─────────────────────────── Progress ─────────────────────────── */

const progressBody = z.object({
  recordedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  weightKg: weight,
  bodyFatPct: z.number().min(2).max(70).nullable().optional(),
  adherencePct: z.number().int().min(0).max(100).nullable().optional(),
  note: text(1000).default(""),
});

/** Goal status from the latest check-in: adherence plus whether weight moves toward the target. */
function deriveStatus(c: { start: number | null; target: number | null; prevWeight: number | null }, weightKg: number | null, adherence: number | null) {
  let toward: boolean | null = null;
  let achieved = false;
  if (c.target !== null && weightKg !== null) {
    const losing = c.start !== null ? c.target < c.start : c.prevWeight !== null ? c.target < c.prevWeight : null;
    if (losing !== null) {
      achieved = losing ? weightKg <= c.target : weightKg >= c.target;
      if (c.prevWeight !== null && c.prevWeight !== weightKg) toward = losing ? weightKg < c.prevWeight : weightKg > c.prevWeight;
    }
  }
  let status: (typeof PROGRESS)[number];
  if (achieved || ((adherence ?? 0) >= 80 && toward !== false)) status = "on_track";
  else if ((adherence !== null && adherence >= 50) || toward === true) status = "improving";
  else status = "needs_focus";
  return { status, achieved };
}

router.post("/diet/desk/clients/:id/progress", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  const id = idParam.safeParse(req.params.id);
  const body = progressBody.safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json({ error: "Enter weight (kg), body fat (%) or adherence (0–100)." });
    return;
  }
  const b = body.data;
  if (b.weightKg == null && b.bodyFatPct == null && b.adherencePct == null) {
    res.status(400).json({ error: "Enter at least one of weight, body fat or plan adherence." });
    return;
  }
  const recordedOn = b.recordedOn ?? istToday();
  if (recordedOn > istToday()) {
    res.status(400).json({ error: "Check-in date can't be in the future." });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const c = (
      await client.query(
        `SELECT id, start_weight AS start, target_weight AS target, current_weight AS "prevWeight", goal_achieved_at AS "achievedAt"
         FROM diet_clients WHERE id = $1 AND staff_id = $2 AND gym_id = $3 FOR UPDATE`,
        [id.data, d.id, d.gymId],
      )
    ).rows[0];
    if (!c) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Client not found." });
      return;
    }
    await client.query(
      `INSERT INTO diet_progress (client_id, staff_id, recorded_on, weight_kg, body_fat_pct, adherence_pct, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id.data, d.id, recordedOn, b.weightKg ?? null, b.bodyFatPct ?? null, b.adherencePct ?? null, b.note],
    );
    // Only the newest check-in moves the client's current weight / status.
    const latest = (
      await client.query(`SELECT max(recorded_on) <= $2::date AS newest FROM diet_progress WHERE client_id = $1 AND recorded_on <> $2::date`, [id.data, recordedOn])
    ).rows[0];
    if (latest.newest !== false) {
      const { status, achieved } = deriveStatus(c, b.weightKg ?? null, b.adherencePct ?? null);
      await client.query(
        `UPDATE diet_clients SET current_weight = COALESCE($2, current_weight), progress_status = $3,
           start_weight = COALESCE(start_weight, $2),
           goal_achieved_at = CASE WHEN $4::boolean THEN COALESCE(goal_achieved_at, now()) ELSE goal_achieved_at END,
           updated_at = now() WHERE id = $1`,
        [id.data, b.weightKg ?? null, status, achieved],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  res.status(201).json((await pool.query(`${CLIENT_SELECT} WHERE c.id = $1`, [id.data])).rows[0]);
});

router.get("/diet/desk/progress", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  const { rows } = await pool.query(
    `SELECT p.id, p.client_id AS "clientId", c.member_name AS "memberName", c.goal,
            to_char(p.recorded_on, 'YYYY-MM-DD') AS "recordedOn", p.weight_kg AS "weightKg", p.body_fat_pct AS "bodyFatPct",
            p.adherence_pct AS "adherencePct", p.note
     FROM diet_progress p JOIN diet_clients c ON c.id = p.client_id
     WHERE c.staff_id = $1 AND c.gym_id = $2 ORDER BY p.recorded_on DESC, p.id DESC LIMIT 200`,
    [d.id, d.gymId],
  );
  res.json(rows);
});

/* ─────────────────────────── Appointments ─────────────────────────── */

router.get("/diet/desk/appointments", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  const rows = await listAppointments(
    d,
    `a.scheduled_at > now() - interval '120 days'`,
    `m.scheduled_at > now() - interval '120 days'`,
    [],
  );
  res.json(rows);
});

const isoWhen = z.string().datetime({ offset: true });
router.post("/diet/desk/appointments", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  const body = z
    .object({ clientId: z.number().int().positive(), scheduledAt: isoWhen, mode: z.enum(MODES).default("in_person"), notes: text(1000).default("") })
    .safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Choose a client, date and time." });
    return;
  }
  const b = body.data;
  const when = new Date(b.scheduledAt);
  if (when.getTime() < Date.now() - 10 * 60000 || when.getTime() > Date.now() + 120 * 86400000) {
    res.status(400).json({ error: "Choose a time from now up to 120 days ahead." });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`diet-appointments:${d.id}`]);
    const c = (await client.query(`SELECT id FROM diet_clients WHERE id = $1 AND staff_id = $2 AND gym_id = $3 AND is_active`, [b.clientId, d.id, d.gymId])).rows[0];
    if (!c) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Client not found." });
      return;
    }
    const clash = (
      await client.query(
        `SELECT 1 FROM diet_appointments WHERE staff_id = $1 AND status IN ('scheduled','confirmed') AND abs(extract(epoch FROM scheduled_at - $2::timestamptz)) < 1800
         UNION ALL
         SELECT 1 FROM member_service_assignments WHERE staff_id = $1 AND status IN ('pending','confirmed') AND abs(extract(epoch FROM scheduled_at - $2::timestamptz)) < 1800
         LIMIT 1`,
        [d.id, when.toISOString()],
      )
    ).rows[0];
    if (clash) {
      await client.query("ROLLBACK");
      res.status(409).json({ error: "You already have an appointment within 30 minutes of that time." });
      return;
    }
    await client.query(
      `INSERT INTO diet_appointments (gym_id, staff_id, client_id, scheduled_at, mode, notes, status) VALUES ($1, $2, $3, $4, $5, $6, 'confirmed')`,
      [d.gymId, d.id, b.clientId, when.toISOString(), b.mode, b.notes],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  res.status(201).json({ ok: true });
});

const deskAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("confirm") }),
  z.object({ action: z.literal("complete"), note: text(2000).min(3, "Write a short consultation note.") }),
  z.object({ action: z.literal("cancel"), reason: text(500).min(1, "Give a cancellation reason.") }),
  z.object({ action: z.literal("no_show") }),
]);

router.post("/diet/desk/appointments/:origin/:id/action", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  const id = idParam.safeParse(req.params.id);
  if (!id.success || !["desk", "assigned"].includes(req.params.origin)) {
    res.status(400).json({ error: "Invalid appointment." });
    return;
  }
  if (req.params.origin === "assigned") {
    // Branch-desk appointments: the dietician may confirm or complete their own (reschedule / cancel stays with the desk).
    const body = memberServiceAction.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.issues[0]?.message ?? "Invalid change." });
      return;
    }
    if (body.data.action === "complete" && !(body.data.note && body.data.note.length >= 3)) {
      res.status(400).json({ error: "Write a short consultation note." });
      return;
    }
    try {
      await actOnMemberService({ gyms: [d.gymId], ownStaffId: d.id }, `staff:${d.id}`, id.data, body.data);
    } catch (error) {
      if (error instanceof GtOnboardingError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      throw error;
    }
    res.json({ ok: true });
    return;
  }
  const body = deskAction.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.issues[0]?.message ?? "Invalid change." });
    return;
  }
  const b = body.data;
  const set =
    b.action === "confirm"
      ? `status = 'confirmed'`
      : b.action === "complete"
        ? `status = 'completed', completed_at = now(), outcome_note = $4`
        : b.action === "cancel"
          ? `status = 'cancelled', cancel_reason = $4`
          : `status = 'no_show'`;
  const from = b.action === "confirm" ? ["scheduled"] : ["scheduled", "confirmed"];
  if (b.action === "complete" || b.action === "no_show") {
    const row = (await pool.query(`SELECT scheduled_at FROM diet_appointments WHERE id = $1 AND staff_id = $2`, [id.data, d.id])).rows[0];
    if (row && new Date(row.scheduled_at).getTime() > Date.now() + 15 * 60000) {
      res.status(409).json({ error: "You can close this appointment after its start time." });
      return;
    }
  }
  const { rowCount } = await pool.query(
    `UPDATE diet_appointments SET ${set}, updated_at = now()
     WHERE id = $1 AND staff_id = $2 AND status = ANY($3::text[])`,
    b.action === "complete" ? [id.data, d.id, from, b.note] : b.action === "cancel" ? [id.data, d.id, from, b.reason] : [id.data, d.id, from],
  );
  if (!rowCount) {
    res.status(409).json({ error: "This appointment has already been updated." });
    return;
  }
  res.json({ ok: true });
});

/* ─────────────────────────── Diet plans ─────────────────────────── */

router.get("/diet/desk/plans", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  const { rows } = await pool.query(
    `SELECT dp.id, dp.title, dp.content, dp.created_at AS "createdAt", c.id AS "clientId",
            COALESCE(c.member_name, dp.member_phone) AS "memberName", c.goal
     FROM member_diet_plans dp
     LEFT JOIN diet_clients c ON c.gym_id = $2 AND c.mobile = right(regexp_replace(dp.member_phone, '\\D', '', 'g'), 10)
     WHERE dp.staff_id = $1 ORDER BY dp.created_at DESC LIMIT 300`,
    [d.id, d.gymId],
  );
  res.json(rows);
});

router.post("/diet/desk/plans", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  const body = z.object({ clientId: z.number().int().positive(), title: text(160).min(3), content: text(8000).min(10) }).safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Choose a client, add a title and write the plan (10+ characters)." });
    return;
  }
  const c = (await pool.query(`SELECT mobile, member_name FROM diet_clients WHERE id = $1 AND staff_id = $2 AND gym_id = $3`, [body.data.clientId, d.id, d.gymId])).rows[0];
  if (!c) {
    res.status(404).json({ error: "Client not found." });
    return;
  }
  // user_id stays NULL: the member app first-claims rows by their last-10 mobile.
  const { rows } = await pool.query(
    `INSERT INTO member_diet_plans (staff_id, staff_name, member_phone, title, content) VALUES ($1, $2, $3, $4, $5)
     RETURNING id, title, content, created_at AS "createdAt"`,
    [d.id, d.name, c.mobile, body.data.title, body.data.content],
  );
  await pool.query(`UPDATE diet_clients SET updated_at = now() WHERE id = $1`, [body.data.clientId]);
  res.status(201).json(rows[0]);
});

/* ─────────────────────────── Meal library ─────────────────────────── */

const MEAL_SELECT = `SELECT m.id, m.name, m.goal, m.meal_time AS "mealTime", m.calories, m.protein_g AS "proteinG", m.content,
  m.staff_id AS "staffId", s.name AS "staffName", m.updated_at AS "updatedAt"
  FROM diet_meals m LEFT JOIN staff s ON s.id = m.staff_id`;

router.get("/diet/desk/meals", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  const { rows } = await pool.query(`${MEAL_SELECT} WHERE m.gym_id = $1 ORDER BY m.goal, m.meal_time, m.name LIMIT 500`, [d.gymId]);
  res.json(rows);
});

const mealBody = z.object({
  name: text(120).min(2),
  goal: z.enum(DIET_GOALS),
  mealTime: z.enum(MEAL_TIMES),
  calories: z.number().int().min(0).max(10000).nullable().optional(),
  proteinG: z.number().int().min(0).max(1000).nullable().optional(),
  content: text(4000).min(3),
});

router.post("/diet/desk/meals", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  const body = mealBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Enter a name and the meal details." });
    return;
  }
  const b = body.data;
  const { rows } = await pool.query(
    `INSERT INTO diet_meals (gym_id, staff_id, name, goal, meal_time, calories, protein_g, content)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [d.gymId, d.id, b.name, b.goal, b.mealTime, b.calories ?? null, b.proteinG ?? null, b.content],
  );
  res.status(201).json((await pool.query(`${MEAL_SELECT} WHERE m.id = $1`, [rows[0].id])).rows[0]);
});

router.patch("/diet/desk/meals/:id", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  const id = idParam.safeParse(req.params.id);
  const body = mealBody.safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json({ error: "Enter a name and the meal details." });
    return;
  }
  const b = body.data;
  const { rowCount } = await pool.query(
    `UPDATE diet_meals SET name = $3, goal = $4, meal_time = $5, calories = $6, protein_g = $7, content = $8, updated_at = now()
     WHERE id = $1 AND gym_id = $2`,
    [id.data, d.gymId, b.name, b.goal, b.mealTime, b.calories ?? null, b.proteinG ?? null, b.content],
  );
  if (!rowCount) {
    res.status(404).json({ error: "Meal not found." });
    return;
  }
  res.json((await pool.query(`${MEAL_SELECT} WHERE m.id = $1`, [id.data])).rows[0]);
});

router.delete("/diet/desk/meals/:id", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  const id = idParam.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: "Invalid meal." });
    return;
  }
  const { rowCount } = await pool.query(`DELETE FROM diet_meals WHERE id = $1 AND gym_id = $2 AND staff_id = $3`, [id.data, d.gymId, d.id]);
  if (!rowCount) {
    res.status(404).json({ error: "Only the dietician who added a meal can delete it." });
    return;
  }
  res.status(204).end();
});

/* ─────────────────────────── Reports ─────────────────────────── */

router.get("/diet/desk/reports", async (req, res): Promise<void> => {
  const d = await requireDietician(req, res);
  if (!d) return;
  const { rows } = await pool.query(
    `WITH months AS (
       SELECT to_char(date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata')) - make_interval(months => g), 'YYYY-MM') AS m
       FROM generate_series(0, 5) g)
     SELECT months.m AS month,
       (SELECT count(*)::int FROM diet_clients c WHERE c.staff_id = $1 AND c.gym_id = $2
          AND to_char(c.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = months.m) AS "newClients",
       (SELECT count(*)::int FROM diet_appointments a WHERE a.staff_id = $1 AND a.gym_id = $2 AND a.status = 'completed'
          AND to_char(a.completed_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = months.m)
       + (SELECT count(*)::int FROM member_service_assignments s WHERE s.service = 'dietician' AND s.staff_id = $1 AND s.gym_id = $2
          AND s.status = 'completed' AND to_char(s.completed_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = months.m) AS consultations,
       (SELECT count(*)::int FROM diet_appointments a WHERE a.staff_id = $1 AND a.gym_id = $2 AND a.status = 'no_show'
          AND to_char(a.scheduled_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = months.m) AS "noShows",
       (SELECT count(*)::int FROM member_diet_plans p WHERE p.staff_id = $1
          AND to_char(p.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = months.m) AS "plansIssued",
       (SELECT count(*)::int FROM diet_progress p JOIN diet_clients c ON c.id = p.client_id WHERE c.staff_id = $1 AND c.gym_id = $2
          AND to_char(p.recorded_on, 'YYYY-MM') = months.m) AS "checkIns",
       (SELECT round(avg(p.adherence_pct))::int FROM diet_progress p JOIN diet_clients c ON c.id = p.client_id
          WHERE c.staff_id = $1 AND c.gym_id = $2 AND to_char(p.recorded_on, 'YYYY-MM') = months.m) AS "avgAdherence",
       (SELECT count(*)::int FROM diet_clients c WHERE c.staff_id = $1 AND c.gym_id = $2
          AND to_char(c.goal_achieved_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = months.m) AS "goalsAchieved"
     FROM months ORDER BY months.m DESC`,
    [d.id, d.gymId],
  );
  const weightChange = (
    await pool.query<{ goal: string; clients: number; avgChange: number | null }>(
      `SELECT goal, count(*)::int AS clients,
              round(avg(current_weight - start_weight)::numeric, 1)::float AS "avgChange"
       FROM diet_clients WHERE staff_id = $1 AND gym_id = $2 AND is_active GROUP BY goal ORDER BY clients DESC`,
      [d.id, d.gymId],
    )
  ).rows;
  res.json({ months: rows, byGoal: weightChange });
});

export default router;
