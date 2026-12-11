import { Router, type Request, type Response } from "express";
import { pool } from "@workspace/db";
import { z } from "zod/v4";

import { requireAdmin } from "../lib/adminAuth";
import { loadStaffOrUnauthorized } from "../lib/staffAuth";

/**
 * Fitness-centre maintenance desk.
 * - Technicians (staff category `technicians`) work only on their own branch.
 * - Admin raises, assigns and manages categories, equipment assets and spare parts.
 * Flow: open → assigned → accepted → in_progress (⇄ on_hold) → completed; cancelled by admin.
 * A technician must accept an assigned job before starting it; declining sends it back to open.
 */
const router = Router();

const DEFAULT_CATEGORIES = [
  "Cardio Equipment",
  "Strength Equipment",
  "Electrical",
  "Plumbing",
  "AC & Ventilation",
  "Civil & Carpentry",
  "Audio, Lights & IT",
  "Housekeeping Equipment",
];
const PRIORITIES = ["low", "medium", "high", "critical"] as const;
const KINDS = ["breakdown", "service", "preventive"] as const;
const ASSET_STATUS = ["working", "under_repair", "out_of_service", "retired"] as const;
const OPEN_STATES = ["open", "assigned", "accepted", "in_progress", "on_hold"];

let ensured: Promise<void> | null = null;
export function ensureMaintenanceTables(): Promise<void> {
  ensured ??= (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS maintenance_categories (
        id serial PRIMARY KEY,
        name text NOT NULL,
        sort_order integer NOT NULL DEFAULT 0,
        is_active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS maintenance_assets (
        id serial PRIMARY KEY,
        gym_id integer NOT NULL,
        category_id integer NOT NULL DEFAULT 0,
        name text NOT NULL,
        asset_code text NOT NULL DEFAULT '',
        zone text NOT NULL DEFAULT '',
        brand text NOT NULL DEFAULT '',
        model text NOT NULL DEFAULT '',
        status text NOT NULL DEFAULT 'working',
        pm_interval_days integer NOT NULL DEFAULT 0,
        last_service_date date,
        notes text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS maintenance_assets_gym_idx ON maintenance_assets (gym_id);
      CREATE TABLE IF NOT EXISTS maintenance_requests (
        id serial PRIMARY KEY,
        gym_id integer NOT NULL,
        category_id integer NOT NULL DEFAULT 0,
        asset_id integer,
        kind text NOT NULL DEFAULT 'breakdown',
        title text NOT NULL,
        description text NOT NULL DEFAULT '',
        zone text NOT NULL DEFAULT '',
        priority text NOT NULL DEFAULT 'medium',
        status text NOT NULL DEFAULT 'open',
        assigned_staff_id integer,
        raised_by_kind text NOT NULL,
        raised_by_id integer NOT NULL,
        raised_by_name text NOT NULL DEFAULT '',
        due_date date,
        assigned_at timestamptz,
        accepted_at timestamptz,
        started_at timestamptz,
        completed_at timestamptz,
        decline_note text,
        resolution_note text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS maintenance_requests_gym_idx ON maintenance_requests (gym_id, status);
      CREATE UNIQUE INDEX IF NOT EXISTS maintenance_requests_open_pm_unique
        ON maintenance_requests (asset_id)
        WHERE kind = 'preventive' AND status IN ('open', 'assigned', 'accepted', 'in_progress', 'on_hold');
      CREATE TABLE IF NOT EXISTS maintenance_parts (
        id serial PRIMARY KEY,
        gym_id integer NOT NULL,
        category_id integer NOT NULL DEFAULT 0,
        name text NOT NULL,
        part_code text NOT NULL DEFAULT '',
        unit text NOT NULL DEFAULT 'pcs',
        quantity integer NOT NULL DEFAULT 0,
        min_quantity integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS maintenance_parts_gym_idx ON maintenance_parts (gym_id);
      CREATE TABLE IF NOT EXISTS maintenance_part_movements (
        id serial PRIMARY KEY,
        part_id integer NOT NULL,
        request_id integer,
        delta integer NOT NULL,
        note text NOT NULL DEFAULT '',
        actor_kind text NOT NULL,
        actor_id integer NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
    `);
    // Code-default categories, materialised once so admin can rename / add / hide them.
    await pool.query(
      `INSERT INTO maintenance_categories (name, sort_order)
       SELECT name, ord FROM unnest($1::text[]) WITH ORDINALITY AS t(name, ord)
       WHERE NOT EXISTS (SELECT 1 FROM maintenance_categories)`,
      [DEFAULT_CATEGORIES],
    );
  })().catch((error) => {
    ensured = null;
    throw error;
  });
  return ensured;
}

function istToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

const REQUEST_SELECT = `
  SELECT r.id, r.gym_id AS "gymId", g.name AS "gymName", r.category_id AS "categoryId",
         COALESCE(c.name, 'General') AS "categoryName", r.asset_id AS "assetId", a.name AS "assetName",
         r.kind, r.title, r.description, r.zone, r.priority, r.status,
         r.assigned_staff_id AS "assignedStaffId", s.name AS "assignedStaffName",
         r.raised_by_kind AS "raisedByKind", r.raised_by_name AS "raisedByName",
         to_char(r.due_date, 'YYYY-MM-DD') AS "dueDate",
         r.assigned_at AS "assignedAt", r.accepted_at AS "acceptedAt", r.started_at AS "startedAt",
         r.completed_at AS "completedAt", r.decline_note AS "declineNote", r.resolution_note AS "resolutionNote",
         r.created_at AS "createdAt", r.updated_at AS "updatedAt",
         COALESCE((SELECT json_agg(json_build_object('partId', m.part_id, 'name', p.name, 'quantity', -m.delta, 'unit', p.unit))
                   FROM maintenance_part_movements m JOIN maintenance_parts p ON p.id = m.part_id
                   WHERE m.request_id = r.id), '[]'::json) AS "partsUsed"
  FROM maintenance_requests r
  LEFT JOIN gyms g ON g.id = r.gym_id
  LEFT JOIN maintenance_categories c ON c.id = r.category_id
  LEFT JOIN maintenance_assets a ON a.id = r.asset_id
  LEFT JOIN staff s ON s.id = r.assigned_staff_id`;

const ASSET_SELECT = `
  SELECT a.id, a.gym_id AS "gymId", a.category_id AS "categoryId", COALESCE(c.name, 'General') AS "categoryName",
         a.name, a.asset_code AS "assetCode", a.zone, a.brand, a.model, a.status,
         a.pm_interval_days AS "pmIntervalDays", to_char(a.last_service_date, 'YYYY-MM-DD') AS "lastServiceDate",
         CASE WHEN a.pm_interval_days > 0
              THEN to_char(COALESCE(a.last_service_date + a.pm_interval_days, (now() AT TIME ZONE 'Asia/Kolkata')::date), 'YYYY-MM-DD')
         END AS "nextServiceDate",
         a.notes,
         (SELECT count(*)::int FROM maintenance_requests r WHERE r.asset_id = a.id AND r.status = ANY($2::text[])) AS "openJobs"
  FROM maintenance_assets a LEFT JOIN maintenance_categories c ON c.id = a.category_id`;

const PART_SELECT = `
  SELECT p.id, p.gym_id AS "gymId", p.category_id AS "categoryId", COALESCE(c.name, 'General') AS "categoryName",
         p.name, p.part_code AS "partCode", p.unit, p.quantity, p.min_quantity AS "minQuantity",
         (p.quantity <= p.min_quantity) AS "lowStock", p.updated_at AS "updatedAt"
  FROM maintenance_parts p LEFT JOIN maintenance_categories c ON c.id = p.category_id`;

async function notifyStaff(staffId: number, title: string, body: string, batchId: string): Promise<void> {
  await pool.query(
    `INSERT INTO notifications (recipient_type, recipient_id, title, body, link, batch_id)
     VALUES ('staff', $1, $2, $3, '/staff-maintenance', $4)`,
    [staffId, title, body, batchId],
  );
}

/** Lazily create preventive jobs for assets due within 3 days (unique index keeps one open PM job per asset). */
async function ensurePmJobs(gymId: number): Promise<void> {
  await pool.query(
    `INSERT INTO maintenance_requests (gym_id, category_id, asset_id, kind, title, description, zone, priority, status,
                                       raised_by_kind, raised_by_id, raised_by_name, due_date)
     SELECT a.gym_id, a.category_id, a.id, 'preventive', 'Preventive service – ' || a.name,
            'Scheduled every ' || a.pm_interval_days || ' days.', a.zone, 'medium', 'open', 'system', 0, 'PM schedule',
            COALESCE(a.last_service_date + a.pm_interval_days, (now() AT TIME ZONE 'Asia/Kolkata')::date)
     FROM maintenance_assets a
     WHERE a.gym_id = $1 AND a.pm_interval_days > 0 AND a.status <> 'retired'
       AND COALESCE(a.last_service_date + a.pm_interval_days, (now() AT TIME ZONE 'Asia/Kolkata')::date)
           <= (now() AT TIME ZONE 'Asia/Kolkata')::date + 3
       AND NOT EXISTS (SELECT 1 FROM maintenance_requests r WHERE r.asset_id = a.id AND r.kind = 'preventive'
                       AND r.status IN ('open', 'assigned', 'accepted', 'in_progress', 'on_hold'))
     ON CONFLICT DO NOTHING`,
    [gymId],
  );
}

type Tech = { id: number; name: string; gymId: number; gymName: string | null };

async function requireTechnician(req: Request, res: Response): Promise<Tech | null> {
  await ensureMaintenanceTables();
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return null;
  if (staff.staffCategory !== "technicians") {
    res.status(403).json({ error: "The maintenance desk is only for technician accounts." });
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

/* ─────────────────────────── Shared ─────────────────────────── */

router.get("/maintenance/categories", async (req, res): Promise<void> => {
  await ensureMaintenanceTables();
  if (!req.session.adminId && !req.session.staffId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const { rows } = await pool.query(
    `SELECT id, name, sort_order AS "sortOrder", is_active AS "isActive" FROM maintenance_categories
     WHERE $1::boolean OR is_active ORDER BY sort_order, name`,
    [Boolean(req.session.adminId)],
  );
  res.json(rows);
});

/* ─────────────────────────── Technician ─────────────────────────── */

router.get("/maintenance/tech/home", async (req, res): Promise<void> => {
  const tech = await requireTechnician(req, res);
  if (!tech) return;
  await ensurePmJobs(tech.gymId);
  const today = istToday();
  const month = today.slice(0, 7);
  const [counts, pm, recent, extra] = await Promise.all([
    pool.query<{ total: number; completed: number; inProgress: number; pending: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status = 'completed')::int AS completed,
              count(*) FILTER (WHERE status = 'in_progress')::int AS "inProgress",
              count(*) FILTER (WHERE status IN ('open', 'assigned', 'accepted', 'on_hold'))::int AS pending
       FROM maintenance_requests
       WHERE gym_id = $1 AND status <> 'cancelled'
         AND (to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = $2 OR status = ANY($3::text[]))`,
      [tech.gymId, month, OPEN_STATES],
    ),
    pool.query<{ done: number; total: number }>(
      `SELECT count(*) FILTER (WHERE status = 'completed')::int AS done, count(*)::int AS total
       FROM maintenance_requests
       WHERE gym_id = $1 AND kind = 'preventive' AND status <> 'cancelled'
         AND to_char(COALESCE(due_date, (created_at AT TIME ZONE 'Asia/Kolkata')::date), 'YYYY-MM') = $2`,
      [tech.gymId, month],
    ),
    pool.query(`${REQUEST_SELECT} WHERE r.gym_id = $1 AND r.status <> 'cancelled' ORDER BY r.updated_at DESC LIMIT 5`, [tech.gymId]),
    pool.query<{ myToday: number; awaiting: number; breakdowns: number; openTasks: number; lowStock: number; pmDue: number; assets: number }>(
      `SELECT
         (SELECT count(*)::int FROM maintenance_requests WHERE gym_id = $1 AND assigned_staff_id = $2
            AND (status IN ('accepted', 'in_progress', 'on_hold')
              OR (status = 'completed' AND (completed_at AT TIME ZONE 'Asia/Kolkata')::date = $3::date))) AS "myToday",
         (SELECT count(*)::int FROM maintenance_requests WHERE gym_id = $1 AND assigned_staff_id = $2 AND status = 'assigned') AS awaiting,
         (SELECT count(*)::int FROM maintenance_requests WHERE gym_id = $1 AND kind = 'breakdown' AND status = ANY($4::text[])) AS breakdowns,
         (SELECT count(*)::int FROM maintenance_requests WHERE gym_id = $1 AND status = 'open') AS "openTasks",
         (SELECT count(*)::int FROM maintenance_parts WHERE gym_id = $1 AND quantity <= min_quantity) AS "lowStock",
         (SELECT count(*)::int FROM maintenance_requests WHERE gym_id = $1 AND kind = 'preventive' AND status = ANY($4::text[])) AS "pmDue",
         (SELECT count(*)::int FROM maintenance_assets WHERE gym_id = $1 AND status <> 'retired') AS assets`,
      [tech.gymId, tech.id, today, OPEN_STATES],
    ),
  ]);
  res.json({
    today,
    month,
    gymName: tech.gymName,
    requests: counts.rows[0],
    pm: pm.rows[0],
    tiles: extra.rows[0],
    recent: recent.rows,
  });
});

router.get("/maintenance/tech/requests", async (req, res): Promise<void> => {
  const tech = await requireTechnician(req, res);
  if (!tech) return;
  const scope = typeof req.query.scope === "string" ? req.query.scope : "all";
  const kind = typeof req.query.kind === "string" && (KINDS as readonly string[]).includes(req.query.kind) ? req.query.kind : null;
  const where =
    scope === "mine"
      ? `r.assigned_staff_id = $2`
      : scope === "open"
        ? `r.status = 'open'`
        : `TRUE`;
  const { rows } = await pool.query(
    `${REQUEST_SELECT}
     WHERE r.gym_id = $1 AND ${where} AND ($3::text IS NULL OR r.kind = $3) AND r.status <> 'cancelled'
     ORDER BY (r.status = 'completed'), CASE r.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
              r.due_date NULLS LAST, r.created_at DESC
     LIMIT 300`,
    [tech.gymId, tech.id, kind],
  );
  res.json(rows);
});

const createRequestBody = z.object({
  categoryId: z.number().int().min(0),
  assetId: z.number().int().positive().nullable().optional(),
  kind: z.enum(KINDS).default("breakdown"),
  title: text(160).min(3),
  description: text(2000).default(""),
  zone: text(80).default(""),
  priority: z.enum(PRIORITIES).default("medium"),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

router.post("/maintenance/tech/requests", async (req, res): Promise<void> => {
  const tech = await requireTechnician(req, res);
  if (!tech) return;
  const body = createRequestBody.extend({ assignToMe: z.boolean().default(true) }).safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Enter a title (3+ characters) and choose a category." });
    return;
  }
  const b = body.data;
  if (b.assetId) {
    const { rows } = await pool.query(`SELECT 1 FROM maintenance_assets WHERE id = $1 AND gym_id = $2`, [b.assetId, tech.gymId]);
    if (!rows.length) {
      res.status(404).json({ error: "That equipment is not in your branch." });
      return;
    }
  }
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO maintenance_requests (gym_id, category_id, asset_id, kind, title, description, zone, priority, status,
       assigned_staff_id, raised_by_kind, raised_by_id, raised_by_name, due_date, assigned_at, accepted_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'staff', $11, $12, $13, $14, $14) RETURNING id`,
    [
      tech.gymId, b.categoryId, b.assetId ?? null, b.kind, b.title, b.description, b.zone, b.priority,
      b.assignToMe ? "accepted" : "open", b.assignToMe ? tech.id : null, tech.id, tech.name, b.dueDate ?? null,
      b.assignToMe ? new Date() : null,
    ],
  );
  if (b.assetId && b.kind === "breakdown") {
    await pool.query(`UPDATE maintenance_assets SET status = 'under_repair', updated_at = now() WHERE id = $1 AND status = 'working'`, [b.assetId]);
  }
  const { rows: out } = await pool.query(`${REQUEST_SELECT} WHERE r.id = $1`, [rows[0].id]);
  res.status(201).json(out[0]);
});

const actionBody = z.object({
  action: z.enum(["claim", "accept", "decline", "start", "hold", "resume", "complete"]),
  note: text(2000).default(""),
  parts: z.array(z.object({ partId: z.number().int().positive(), quantity: z.number().int().positive().max(1000) })).max(20).default([]),
});

router.post("/maintenance/tech/requests/:id/action", async (req, res): Promise<void> => {
  const tech = await requireTechnician(req, res);
  if (!tech) return;
  const id = idParam.safeParse(req.params.id);
  const body = actionBody.safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json({ error: "Choose a valid action." });
    return;
  }
  const { action, note, parts } = body.data;
  if (action === "decline" && note.length < 3) {
    res.status(400).json({ error: "Add a short reason for declining." });
    return;
  }
  if (action === "complete" && note.length < 3) {
    res.status(400).json({ error: "Add a short note on what was done." });
    return;
  }
  // Each transition is a single conditional UPDATE so double taps / races can't skip a step.
  const transitions: Record<string, { from: string[]; set: string; mine: boolean }> = {
    claim: { from: ["open"], set: `status = 'accepted', assigned_staff_id = $3, assigned_at = now(), accepted_at = now()`, mine: false },
    accept: { from: ["assigned"], set: `status = 'accepted', accepted_at = now()`, mine: true },
    decline: { from: ["assigned"], set: `status = 'open', assigned_staff_id = NULL, assigned_at = NULL, decline_note = $6::text`, mine: true },
    start: { from: ["accepted"], set: `status = 'in_progress', started_at = COALESCE(started_at, now())`, mine: true },
    hold: { from: ["in_progress"], set: `status = 'on_hold'`, mine: true },
    resume: { from: ["on_hold"], set: `status = 'in_progress'`, mine: true },
    complete: { from: ["in_progress", "on_hold"], set: `status = 'completed', completed_at = now(), resolution_note = $6::text`, mine: true },
  };
  const t = transitions[action];
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ id: number; asset_id: number | null; kind: string; title: string }>(
      `UPDATE maintenance_requests SET ${t.set}, updated_at = now()
       WHERE id = $1 AND gym_id = $2 AND status = ANY($4::text[]) AND (NOT $5::boolean OR assigned_staff_id = $3::int)
       RETURNING id, asset_id, kind, title`,
      [id.data, tech.gymId, tech.id, t.from, t.mine, ...(t.set.includes("$6") ? [note] : [])],
    );
    const row = rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      const { rows: cur } = await pool.query<{ status: string; assigned_staff_id: number | null }>(
        `SELECT status, assigned_staff_id FROM maintenance_requests WHERE id = $1 AND gym_id = $2`,
        [id.data, tech.gymId],
      );
      if (!cur[0]) res.status(404).json({ error: "Request not found in your branch." });
      else if (t.mine && cur[0].assigned_staff_id !== tech.id) res.status(403).json({ error: "This job is assigned to another technician." });
      else res.status(409).json({ error: `This job is already ${cur[0].status.replace(/_/g, " ")}. Pull to refresh.` });
      return;
    }
    if (action === "complete") {
      for (const p of parts) {
        const { rows: stock } = await client.query<{ quantity: number; name: string }>(
          `SELECT quantity, name FROM maintenance_parts WHERE id = $1 AND gym_id = $2 FOR UPDATE`,
          [p.partId, tech.gymId],
        );
        if (!stock[0]) throw Object.assign(new Error("Part not found in your branch."), { status: 404 });
        if (stock[0].quantity < p.quantity) {
          throw Object.assign(new Error(`Only ${stock[0].quantity} ${stock[0].name} left in stock.`), { status: 409 });
        }
        await client.query(`UPDATE maintenance_parts SET quantity = quantity - $2, updated_at = now() WHERE id = $1`, [p.partId, p.quantity]);
        await client.query(
          `INSERT INTO maintenance_part_movements (part_id, request_id, delta, note, actor_kind, actor_id)
           VALUES ($1, $2, $3, $4, 'staff', $5)`,
          [p.partId, row.id, -p.quantity, `Used on job #${row.id}`, tech.id],
        );
      }
      if (row.asset_id) {
        await client.query(
          `UPDATE maintenance_assets SET
             status = CASE WHEN status IN ('under_repair', 'out_of_service') THEN 'working' ELSE status END,
             last_service_date = CASE WHEN $2 = 'preventive' THEN (now() AT TIME ZONE 'Asia/Kolkata')::date ELSE last_service_date END,
             updated_at = now()
           WHERE id = $1`,
          [row.asset_id, row.kind],
        );
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    const status = (error as { status?: number }).status;
    if (status) {
      res.status(status).json({ error: (error as Error).message });
      return;
    }
    throw error;
  } finally {
    client.release();
  }
  const { rows: out } = await pool.query(`${REQUEST_SELECT} WHERE r.id = $1`, [id.data]);
  res.json(out[0]);
});

router.get("/maintenance/tech/assets", async (req, res): Promise<void> => {
  const tech = await requireTechnician(req, res);
  if (!tech) return;
  const { rows } = await pool.query(
    `${ASSET_SELECT} WHERE a.gym_id = $1 AND a.status <> 'retired' ORDER BY a.name`,
    [tech.gymId, OPEN_STATES],
  );
  res.json(rows);
});

router.post("/maintenance/tech/assets/:id/status", async (req, res): Promise<void> => {
  const tech = await requireTechnician(req, res);
  if (!tech) return;
  const id = idParam.safeParse(req.params.id);
  const body = z.object({ status: z.enum(["working", "under_repair", "out_of_service"]) }).safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json({ error: "Choose a valid equipment status." });
    return;
  }
  const { rowCount } = await pool.query(
    `UPDATE maintenance_assets SET status = $3, updated_at = now() WHERE id = $1 AND gym_id = $2 AND status <> 'retired'`,
    [id.data, tech.gymId, body.data.status],
  );
  if (!rowCount) {
    res.status(404).json({ error: "Equipment not found in your branch." });
    return;
  }
  res.json({ ok: true });
});

router.get("/maintenance/tech/parts", async (req, res): Promise<void> => {
  const tech = await requireTechnician(req, res);
  if (!tech) return;
  const { rows } = await pool.query(`${PART_SELECT} WHERE p.gym_id = $1 ORDER BY (p.quantity <= p.min_quantity) DESC, p.name`, [tech.gymId]);
  res.json(rows);
});

router.post("/maintenance/tech/parts/:id/adjust", async (req, res): Promise<void> => {
  const tech = await requireTechnician(req, res);
  if (!tech) return;
  const id = idParam.safeParse(req.params.id);
  const body = z.object({ delta: z.number().int().min(-1000).max(1000).refine((n) => n !== 0), note: text(300).default("") }).safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json({ error: "Enter a stock change other than zero." });
    return;
  }
  const { rows } = await pool.query(
    `UPDATE maintenance_parts SET quantity = quantity + $3, updated_at = now()
     WHERE id = $1 AND gym_id = $2 AND quantity + $3 >= 0 RETURNING id`,
    [id.data, tech.gymId, body.data.delta],
  );
  if (!rows[0]) {
    res.status(409).json({ error: "Stock can't go below zero, or the part isn't in your branch." });
    return;
  }
  await pool.query(
    `INSERT INTO maintenance_part_movements (part_id, delta, note, actor_kind, actor_id) VALUES ($1, $2, $3, 'staff', $4)`,
    [id.data, body.data.delta, body.data.note || (body.data.delta > 0 ? "Restocked" : "Adjusted"), tech.id],
  );
  res.json({ ok: true });
});

/* ─────────────────────────── Admin ─────────────────────────── */

router.get("/admin/maintenance/overview", requireAdmin, async (req, res): Promise<void> => {
  await ensureMaintenanceTables();
  const gymId = idParam.safeParse(req.query.gymId);
  const g = gymId.success ? gymId.data : null;
  if (g) await ensurePmJobs(g);
  const [requests, assets, parts, categories, technicians, gyms] = await Promise.all([
    pool.query(`${REQUEST_SELECT} WHERE ($1::int IS NULL OR r.gym_id = $1) ORDER BY (r.status IN ('completed', 'cancelled')), r.created_at DESC LIMIT 500`, [g]),
    pool.query(`${ASSET_SELECT} WHERE ($1::int IS NULL OR a.gym_id = $1) ORDER BY a.gym_id, a.name`, [g, OPEN_STATES]),
    pool.query(`${PART_SELECT} WHERE ($1::int IS NULL OR p.gym_id = $1) ORDER BY p.gym_id, p.name`, [g]),
    pool.query(`SELECT id, name, sort_order AS "sortOrder", is_active AS "isActive" FROM maintenance_categories ORDER BY sort_order, name`),
    pool.query(
      `SELECT s.id, s.name, s.gym_id AS "gymId", g.name AS "gymName" FROM staff s LEFT JOIN gyms g ON g.id = s.gym_id
       WHERE s.staff_category = 'technicians' AND s.is_active AND s.archived_at IS NULL ORDER BY s.name`,
    ),
    pool.query(`SELECT id, name FROM gyms ORDER BY name`),
  ]);
  res.json({
    requests: requests.rows,
    assets: assets.rows,
    parts: parts.rows,
    categories: categories.rows,
    technicians: technicians.rows,
    gyms: gyms.rows,
  });
});

async function technicianInGym(staffId: number, gymId: number): Promise<string | null> {
  const { rows } = await pool.query<{ name: string }>(
    `SELECT name FROM staff WHERE id = $1 AND gym_id = $2 AND staff_category = 'technicians' AND is_active AND archived_at IS NULL`,
    [staffId, gymId],
  );
  return rows[0]?.name ?? null;
}

router.post("/admin/maintenance/requests", requireAdmin, async (req, res): Promise<void> => {
  await ensureMaintenanceTables();
  const body = createRequestBody.extend({ gymId: z.number().int().positive(), assignedStaffId: z.number().int().positive().nullable().optional() }).safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Choose a branch and category, and enter a title (3+ characters)." });
    return;
  }
  const b = body.data;
  if (b.assignedStaffId && !(await technicianInGym(b.assignedStaffId, b.gymId))) {
    res.status(400).json({ error: "Assign a technician from the same branch." });
    return;
  }
  if (b.assetId) {
    const { rows } = await pool.query(`SELECT 1 FROM maintenance_assets WHERE id = $1 AND gym_id = $2`, [b.assetId, b.gymId]);
    if (!rows.length) {
      res.status(400).json({ error: "That equipment is not in the chosen branch." });
      return;
    }
  }
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO maintenance_requests (gym_id, category_id, asset_id, kind, title, description, zone, priority, status,
       assigned_staff_id, raised_by_kind, raised_by_id, raised_by_name, due_date, assigned_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'admin', $11, 'Admin', $12, CASE WHEN $10::int IS NULL THEN NULL ELSE now() END)
     RETURNING id`,
    [b.gymId, b.categoryId, b.assetId ?? null, b.kind, b.title, b.description, b.zone, b.priority,
      b.assignedStaffId ? "assigned" : "open", b.assignedStaffId ?? null, req.session.adminId, b.dueDate ?? null],
  );
  if (b.assetId && b.kind === "breakdown") {
    await pool.query(`UPDATE maintenance_assets SET status = 'under_repair', updated_at = now() WHERE id = $1 AND status = 'working'`, [b.assetId]);
  }
  if (b.assignedStaffId) {
    void notifyStaff(b.assignedStaffId, "New maintenance job", `${b.title} (${b.priority} priority). Accept it to start work.`, `maintenance:${rows[0].id}:assign:${b.assignedStaffId}`)
      .catch((error) => req.log?.warn({ err: error }, "Maintenance assignment notification failed"));
  }
  const { rows: out } = await pool.query(`${REQUEST_SELECT} WHERE r.id = $1`, [rows[0].id]);
  res.status(201).json(out[0]);
});

router.patch("/admin/maintenance/requests/:id", requireAdmin, async (req, res): Promise<void> => {
  await ensureMaintenanceTables();
  const id = idParam.safeParse(req.params.id);
  const body = z.object({
    assignedStaffId: z.number().int().positive().nullable().optional(),
    priority: z.enum(PRIORITIES).optional(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    cancel: z.boolean().optional(),
  }).safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json({ error: "Check the request changes and try again." });
    return;
  }
  const { rows: cur } = await pool.query<{ gym_id: number; status: string; assigned_staff_id: number | null; title: string; priority: string }>(
    `SELECT gym_id, status, assigned_staff_id, title, priority FROM maintenance_requests WHERE id = $1`,
    [id.data],
  );
  const r = cur[0];
  if (!r) {
    res.status(404).json({ error: "Request not found." });
    return;
  }
  if (r.status === "completed" || r.status === "cancelled") {
    res.status(409).json({ error: `This request is already ${r.status}.` });
    return;
  }
  const b = body.data;
  if (b.cancel) {
    await pool.query(`UPDATE maintenance_requests SET status = 'cancelled', updated_at = now() WHERE id = $1`, [id.data]);
  } else {
    if (b.assignedStaffId !== undefined && b.assignedStaffId !== r.assigned_staff_id) {
      if (r.status === "in_progress" || r.status === "on_hold") {
        res.status(409).json({ error: "Work has started on this job; it can't be reassigned now." });
        return;
      }
      if (b.assignedStaffId && !(await technicianInGym(b.assignedStaffId, r.gym_id))) {
        res.status(400).json({ error: "Assign a technician from the same branch." });
        return;
      }
      await pool.query(
        `UPDATE maintenance_requests SET assigned_staff_id = $2, status = $3, assigned_at = CASE WHEN $2::int IS NULL THEN NULL ELSE now() END,
                accepted_at = NULL, decline_note = NULL, updated_at = now() WHERE id = $1`,
        [id.data, b.assignedStaffId, b.assignedStaffId ? "assigned" : "open"],
      );
      if (b.assignedStaffId) {
        void notifyStaff(b.assignedStaffId, "New maintenance job", `${r.title} (${b.priority ?? r.priority} priority). Accept it to start work.`, `maintenance:${id.data}:assign:${b.assignedStaffId}:${Date.now()}`)
          .catch((error) => req.log?.warn({ err: error }, "Maintenance assignment notification failed"));
      }
    }
    if (b.priority || b.dueDate !== undefined) {
      await pool.query(
        `UPDATE maintenance_requests SET priority = COALESCE($2, priority),
                due_date = CASE WHEN $4::boolean THEN $3::date ELSE due_date END, updated_at = now() WHERE id = $1`,
        [id.data, b.priority ?? null, b.dueDate ?? null, b.dueDate !== undefined],
      );
    }
  }
  const { rows: out } = await pool.query(`${REQUEST_SELECT} WHERE r.id = $1`, [id.data]);
  res.json(out[0]);
});

const assetBody = z.object({
  gymId: z.number().int().positive(),
  categoryId: z.number().int().min(0),
  name: text(120).min(2),
  assetCode: text(60).default(""),
  zone: text(80).default(""),
  brand: text(80).default(""),
  model: text(80).default(""),
  status: z.enum(ASSET_STATUS).default("working"),
  pmIntervalDays: z.number().int().min(0).max(730).default(0),
  lastServiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  notes: text(1000).default(""),
});

router.post("/admin/maintenance/assets", requireAdmin, async (req, res): Promise<void> => {
  await ensureMaintenanceTables();
  const body = assetBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Choose a branch and enter the equipment name." });
    return;
  }
  const b = body.data;
  const { rows } = await pool.query(
    `INSERT INTO maintenance_assets (gym_id, category_id, name, asset_code, zone, brand, model, status, pm_interval_days, last_service_date, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [b.gymId, b.categoryId, b.name, b.assetCode, b.zone, b.brand, b.model, b.status, b.pmIntervalDays, b.lastServiceDate, b.notes],
  );
  res.status(201).json({ id: rows[0].id });
});

router.patch("/admin/maintenance/assets/:id", requireAdmin, async (req, res): Promise<void> => {
  await ensureMaintenanceTables();
  const id = idParam.safeParse(req.params.id);
  const body = assetBody.safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json({ error: "Check the equipment details and try again." });
    return;
  }
  const b = body.data;
  const { rowCount } = await pool.query(
    `UPDATE maintenance_assets SET gym_id = $2, category_id = $3, name = $4, asset_code = $5, zone = $6, brand = $7, model = $8,
       status = $9, pm_interval_days = $10, last_service_date = $11, notes = $12, updated_at = now() WHERE id = $1`,
    [id.data, b.gymId, b.categoryId, b.name, b.assetCode, b.zone, b.brand, b.model, b.status, b.pmIntervalDays, b.lastServiceDate, b.notes],
  );
  if (!rowCount) {
    res.status(404).json({ error: "Equipment not found." });
    return;
  }
  res.json({ ok: true });
});

const partBody = z.object({
  gymId: z.number().int().positive(),
  categoryId: z.number().int().min(0),
  name: text(120).min(2),
  partCode: text(60).default(""),
  unit: text(20).min(1).default("pcs"),
  quantity: z.number().int().min(0).max(100000),
  minQuantity: z.number().int().min(0).max(100000).default(0),
});

router.post("/admin/maintenance/parts", requireAdmin, async (req, res): Promise<void> => {
  await ensureMaintenanceTables();
  const body = partBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Choose a branch, enter the part name and a stock quantity." });
    return;
  }
  const b = body.data;
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO maintenance_parts (gym_id, category_id, name, part_code, unit, quantity, min_quantity)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [b.gymId, b.categoryId, b.name, b.partCode, b.unit, b.quantity, b.minQuantity],
  );
  await pool.query(
    `INSERT INTO maintenance_part_movements (part_id, delta, note, actor_kind, actor_id) VALUES ($1, $2, 'Opening stock', 'admin', $3)`,
    [rows[0].id, b.quantity, req.session.adminId],
  );
  res.status(201).json({ id: rows[0].id });
});

router.patch("/admin/maintenance/parts/:id", requireAdmin, async (req, res): Promise<void> => {
  await ensureMaintenanceTables();
  const id = idParam.safeParse(req.params.id);
  const body = partBody.safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json({ error: "Check the part details and try again." });
    return;
  }
  const b = body.data;
  const { rows } = await pool.query<{ old: number }>(
    `UPDATE maintenance_parts p SET gym_id = $2, category_id = $3, name = $4, part_code = $5, unit = $6, quantity = $7,
       min_quantity = $8, updated_at = now()
     FROM (SELECT quantity AS old FROM maintenance_parts WHERE id = $1 FOR UPDATE) prev
     WHERE p.id = $1 RETURNING prev.old`,
    [id.data, b.gymId, b.categoryId, b.name, b.partCode, b.unit, b.quantity, b.minQuantity],
  );
  if (!rows[0]) {
    res.status(404).json({ error: "Part not found." });
    return;
  }
  if (rows[0].old !== b.quantity) {
    await pool.query(
      `INSERT INTO maintenance_part_movements (part_id, delta, note, actor_kind, actor_id) VALUES ($1, $2, 'Admin stock correction', 'admin', $3)`,
      [id.data, b.quantity - rows[0].old, req.session.adminId],
    );
  }
  res.json({ ok: true });
});

router.post("/admin/maintenance/categories", requireAdmin, async (req, res): Promise<void> => {
  await ensureMaintenanceTables();
  const body = z.object({ name: text(80).min(2) }).safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Enter a category name." });
    return;
  }
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO maintenance_categories (name, sort_order)
     VALUES ($1, COALESCE((SELECT max(sort_order) + 1 FROM maintenance_categories), 1)) RETURNING id`,
    [body.data.name],
  );
  res.status(201).json({ id: rows[0].id });
});

router.patch("/admin/maintenance/categories/:id", requireAdmin, async (req, res): Promise<void> => {
  await ensureMaintenanceTables();
  const id = idParam.safeParse(req.params.id);
  const body = z.object({ name: text(80).min(2).optional(), isActive: z.boolean().optional() }).safeParse(req.body);
  if (!id.success || !body.success) {
    res.status(400).json({ error: "Check the category and try again." });
    return;
  }
  const { rowCount } = await pool.query(
    `UPDATE maintenance_categories SET name = COALESCE($2, name), is_active = COALESCE($3, is_active) WHERE id = $1`,
    [id.data, body.data.name ?? null, body.data.isActive ?? null],
  );
  if (!rowCount) {
    res.status(404).json({ error: "Category not found." });
    return;
  }
  res.json({ ok: true });
});

export default router;
