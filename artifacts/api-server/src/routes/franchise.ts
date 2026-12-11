import { Router, type IRouter, type NextFunction, type Request, type Response } from "express";
import { inArray } from "drizzle-orm";
import { db, gymsTable, pool } from "@workspace/db";
import { z } from "zod/v4";

import { hashPassword, requireAdmin, STAFF_SESSION_MAX_AGE_MS, verifyPassword } from "../lib/adminAuth";
import { buildClientRenewalsDashboard } from "../lib/clientRenewalStore";
import { listPaymentCollections } from "../lib/paymentCollections";
import { ensureCheckinsTable } from "./staffMemberCheckins";
import { gymColumns, toRenewalGym } from "./branchPulse";

/**
 * Franchisee accounts: admin-created owner logins (username / email + password) that are
 * limited to the branches assigned to them. Everything a franchisee sees is the same branch
 * data the club already records (CRM bills, online purchases, PT, appointments, staff,
 * maintenance) — there is no separate data store, so every desk keeps working unchanged.
 */
declare module "express-session" {
  interface SessionData {
    franchiseeId?: number;
  }
}

const router: IRouter = Router();

let ensured: Promise<void> | null = null;
export function ensureFranchiseeTable(): Promise<void> {
  ensured ??= pool
    .query(`
      CREATE TABLE IF NOT EXISTS franchisees (
        id serial PRIMARY KEY,
        name text NOT NULL,
        username text NOT NULL,
        email text NOT NULL DEFAULT '',
        phone text NOT NULL DEFAULT '',
        password_hash text NOT NULL,
        gym_ids integer[] NOT NULL DEFAULT '{}',
        utilization_target integer NOT NULL DEFAULT 75,
        is_active boolean NOT NULL DEFAULT true,
        last_login_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS franchisees_username_unique ON franchisees (lower(username));
      CREATE UNIQUE INDEX IF NOT EXISTS franchisees_email_unique ON franchisees (lower(email)) WHERE email <> '';
    `)
    .then(() => undefined)
    .catch((error) => {
      ensured = null;
      throw error;
    });
  return ensured;
}

type FranchiseeRow = {
  id: number;
  name: string;
  username: string;
  email: string;
  phone: string;
  password_hash: string;
  gym_ids: number[];
  utilization_target: number;
  is_active: boolean;
  last_login_at: Date | null;
  created_at: Date;
};

const publicRow = (r: FranchiseeRow) => ({
  id: r.id,
  name: r.name,
  username: r.username,
  email: r.email,
  phone: r.phone,
  gymIds: r.gym_ids ?? [],
  utilizationTarget: r.utilization_target,
  isActive: r.is_active,
  lastLoginAt: r.last_login_at ? r.last_login_at.toISOString() : null,
  createdAt: r.created_at.toISOString(),
});

const isUnique = (e: unknown) =>
  (e as { code?: string })?.code === "23505" || (e as { cause?: { code?: string } })?.cause?.code === "23505";

// ───────────────────────── Admin management ─────────────────────────

const usernameSchema = z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/, "Username may use letters, numbers, . _ -");
const createSchema = z.object({
  name: z.string().trim().min(2).max(120),
  username: usernameSchema,
  email: z.string().trim().toLowerCase().email().max(160),
  phone: z.string().trim().max(20).optional().default(""),
  password: z.string().min(6).max(100),
  gymIds: z.array(z.number().int().positive()).max(100).default([]),
  utilizationTarget: z.number().int().min(1).max(100).optional().default(75),
});
const updateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  username: usernameSchema.optional(),
  email: z.string().trim().toLowerCase().email().max(160).optional(),
  phone: z.string().trim().max(20).optional(),
  gymIds: z.array(z.number().int().positive()).max(100).optional(),
  utilizationTarget: z.number().int().min(1).max(100).optional(),
  isActive: z.boolean().optional(),
});

async function validGymIds(ids: number[]): Promise<number[] | null> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const rows = await db.select({ id: gymsTable.id }).from(gymsTable).where(inArray(gymsTable.id, unique));
  return rows.length === unique.length ? unique : null;
}

router.get("/admin/franchisees", requireAdmin, async (_req, res): Promise<void> => {
  await ensureFranchiseeTable();
  const { rows } = await pool.query<FranchiseeRow>(`SELECT * FROM franchisees ORDER BY id`);
  res.json(rows.map(publicRow));
});

router.post("/admin/franchisees", requireAdmin, async (req, res): Promise<void> => {
  await ensureFranchiseeTable();
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid details" });
    return;
  }
  const b = parsed.data;
  const gymIds = await validGymIds(b.gymIds);
  if (!gymIds) {
    res.status(400).json({ error: "One or more branches no longer exist." });
    return;
  }
  try {
    const { rows } = await pool.query<FranchiseeRow>(
      `INSERT INTO franchisees (name, username, email, phone, password_hash, gym_ids, utilization_target)
       VALUES ($1,$2,$3,$4,$5,$6::int[],$7) RETURNING *`,
      [b.name, b.username, b.email, b.phone, await hashPassword(b.password), gymIds, b.utilizationTarget],
    );
    res.status(201).json(publicRow(rows[0]!));
  } catch (e) {
    if (isUnique(e)) {
      res.status(409).json({ error: "That username or email is already used by another franchisee." });
      return;
    }
    throw e;
  }
});

router.patch("/admin/franchisees/:id", requireAdmin, async (req, res): Promise<void> => {
  await ensureFranchiseeTable();
  const id = Number(req.params.id);
  const parsed = updateSchema.safeParse(req.body);
  if (!Number.isInteger(id) || !parsed.success) {
    res.status(400).json({ error: parsed.success ? "Invalid id" : parsed.error.issues[0]?.message ?? "Invalid details" });
    return;
  }
  const b = parsed.data;
  let gymIds: number[] | null = null;
  if (b.gymIds) {
    gymIds = await validGymIds(b.gymIds);
    if (!gymIds) {
      res.status(400).json({ error: "One or more branches no longer exist." });
      return;
    }
  }
  try {
    const { rows } = await pool.query<FranchiseeRow>(
      `UPDATE franchisees SET
         name = COALESCE($2::text, name),
         username = COALESCE($3::text, username),
         email = COALESCE($4::text, email),
         phone = COALESCE($5::text, phone),
         gym_ids = COALESCE($6::int[], gym_ids),
         utilization_target = COALESCE($7::int, utilization_target),
         is_active = COALESCE($8::boolean, is_active)
       WHERE id = $1 RETURNING *`,
      [id, b.name ?? null, b.username ?? null, b.email ?? null, b.phone ?? null, gymIds, b.utilizationTarget ?? null, b.isActive ?? null],
    );
    if (!rows[0]) {
      res.status(404).json({ error: "Franchisee not found" });
      return;
    }
    res.json(publicRow(rows[0]));
  } catch (e) {
    if (isUnique(e)) {
      res.status(409).json({ error: "That username or email is already used by another franchisee." });
      return;
    }
    throw e;
  }
});

router.post("/admin/franchisees/:id/reset-password", requireAdmin, async (req, res): Promise<void> => {
  await ensureFranchiseeTable();
  const id = Number(req.params.id);
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!Number.isInteger(id) || password.length < 6) {
    res.status(400).json({ error: "Password must be at least 6 characters." });
    return;
  }
  const r = await pool.query(`UPDATE franchisees SET password_hash = $2 WHERE id = $1`, [id, await hashPassword(password)]);
  if (!r.rowCount) {
    res.status(404).json({ error: "Franchisee not found" });
    return;
  }
  res.json({ ok: true });
});

router.delete("/admin/franchisees/:id", requireAdmin, async (req, res): Promise<void> => {
  await ensureFranchiseeTable();
  const id = Number(req.params.id);
  const r = await pool.query(`DELETE FROM franchisees WHERE id = $1`, [id]);
  if (!r.rowCount) {
    res.status(404).json({ error: "Franchisee not found" });
    return;
  }
  res.json({ ok: true });
});

// ───────────────────────── Franchisee auth ─────────────────────────

const failures = new Map<string, { n: number; until: number }>();
const FAIL_LIMIT = 10;
const FAIL_WINDOW_MS = 15 * 60_000;

router.post("/franchise/login", async (req: Request, res: Response): Promise<void> => {
  await ensureFranchiseeTable();
  const ip = req.ip ?? "unknown";
  const f = failures.get(ip);
  if (f && f.until > Date.now() && f.n >= FAIL_LIMIT) {
    res.status(429).json({ error: "Too many attempts. Please try again in a few minutes." });
    return;
  }
  const identifier = typeof req.body?.identifier === "string" ? req.body.identifier.trim().toLowerCase() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!identifier || !password) {
    res.status(400).json({ error: "Enter your username or email, and your password." });
    return;
  }
  const { rows } = await pool.query<FranchiseeRow>(
    `SELECT * FROM franchisees WHERE lower(username) = $1 OR (email <> '' AND lower(email) = $1) LIMIT 1`,
    [identifier],
  );
  const row = rows[0];
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    const cur = f && f.until > Date.now() ? f : { n: 0, until: Date.now() + FAIL_WINDOW_MS };
    failures.set(ip, { n: cur.n + 1, until: cur.until });
    res.status(401).json({ error: "Invalid username/email or password" });
    return;
  }
  if (!row.is_active) {
    res.status(403).json({ error: "This franchisee account is disabled. Contact Iconic Fitness admin." });
    return;
  }
  failures.delete(ip);
  req.session.regenerate((err) => {
    if (err) {
      res.status(500).json({ error: "Login failed" });
      return;
    }
    req.session.franchiseeId = row.id;
    req.session.cookie.maxAge = STAFF_SESSION_MAX_AGE_MS;
    req.session.save(async (saveErr) => {
      if (saveErr) {
        res.status(500).json({ error: "Login failed" });
        return;
      }
      await pool.query(`UPDATE franchisees SET last_login_at = now() WHERE id = $1`, [row.id]).catch(() => undefined);
      res.json(await profileOf(row));
    });
  });
});

router.post("/franchise/logout", (req: Request, res: Response): void => {
  delete req.session.franchiseeId;
  req.session.save(() => res.json({ ok: true }));
});

type FranchiseReq = Request & { franchisee?: FranchiseeRow };

/** Re-reads the account on every request so disabling it or changing branches applies immediately. */
async function requireFranchisee(req: FranchiseReq, res: Response, next: NextFunction): Promise<void> {
  const id = req.session.franchiseeId;
  if (!id) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  await ensureFranchiseeTable();
  const { rows } = await pool.query<FranchiseeRow>(`SELECT * FROM franchisees WHERE id = $1`, [id]);
  const row = rows[0];
  if (!row || !row.is_active) {
    delete req.session.franchiseeId;
    res.status(401).json({ error: row ? "This franchisee account is disabled." : "Account no longer exists" });
    return;
  }
  req.franchisee = row;
  next();
}

async function branchesOf(row: FranchiseeRow) {
  if (!row.gym_ids?.length) return [];
  const gyms = await db.select(gymColumns).from(gymsTable).where(inArray(gymsTable.id, row.gym_ids));
  return gyms.map(toRenewalGym).sort((a, b) => a.name.localeCompare(b.name));
}

async function profileOf(row: FranchiseeRow) {
  const branches = await branchesOf(row);
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    email: row.email,
    phone: row.phone,
    utilizationTarget: row.utilization_target,
    branches: branches.map((b) => ({ id: b.id, name: b.name, area: b.area })),
  };
}

router.get("/franchise/me", requireFranchisee, async (req: FranchiseReq, res): Promise<void> => {
  res.json(await profileOf(req.franchisee!));
});

/** Resolve `?gymId=` against the franchisee's branches. Missing → first branch. Not theirs → 403. */
async function pickGym(req: FranchiseReq, res: Response) {
  const branches = await branchesOf(req.franchisee!);
  if (branches.length === 0) {
    res.status(403).json({ error: "No branch is assigned to this franchisee account yet." });
    return null;
  }
  const raw = req.query.gymId;
  if (raw === undefined || raw === "") return branches[0]!;
  const gym = branches.find((b) => b.id === Number(raw));
  if (!gym) {
    res.status(403).json({ error: "This branch is not assigned to your account." });
    return null;
  }
  return gym;
}

// ───────────────────────── Data helpers ─────────────────────────

/** Tables created lazily by other desks may not exist yet on a fresh database. */
async function safeRows<T extends Record<string, unknown>>(sql: string, params: unknown[]): Promise<T[]> {
  try {
    return (await pool.query<T>(sql, params)).rows;
  } catch (e) {
    if ((e as { code?: string }).code === "42P01") return [];
    throw e;
  }
}

const trend = (cur: number, prev: number): number | null => (prev > 0 ? Math.round(((cur - prev) / prev) * 100) : null);
const CURRENT = new Set(["active", "expiring_today", "expiring_1_7", "expiring_8_15", "expiring_16_30"]);
const isHold = (status: string) => /pause|hold|freez/i.test(status);
const last10 = (v: string) => v.replace(/\D/g, "").slice(-10);

function istMonthBounds() {
  const now = new Date(Date.now() + 330 * 60_000);
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return {
    today: iso(now),
    monthStart: iso(new Date(Date.UTC(y, m, 1))),
    prevStart: iso(new Date(Date.UTC(y, m - 1, 1))),
    monthLabel: new Date(Date.UTC(y, m, 1)).toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }),
  };
}

async function members(gym: ReturnType<typeof toRenewalGym>) {
  const r = await buildClientRenewalsDashboard({ gyms: [gym], status: "all", view: "current", page: 1, pageSize: 50_000 });
  return r.rows;
}

const homeCache = new Map<string, { at: number; data: unknown }>();
const HOME_TTL_MS = 60_000;

router.get("/franchise/home", requireFranchisee, async (req: FranchiseReq, res): Promise<void> => {
  const gym = await pickGym(req, res);
  if (!gym) return;
  const key = `${gym.id}:${req.franchisee!.utilization_target}`;
  const hit = homeCache.get(key);
  if (hit && Date.now() - hit.at < HOME_TTL_MS && req.query.fresh !== "1") {
    res.json(hit.data);
    return;
  }
  await ensureCheckinsTable();
  const { today, monthStart, prevStart, monthLabel } = istMonthBounds();
  const ids = [gym.id];

  const [rows, revenue, pt, seen, activity] = await Promise.all([
    members(gym),
    pool.query<{ cur: string; prev: string }>(
      `WITH t AS (
         SELECT amount_inr::float8 AS amt, (paid_at AT TIME ZONE 'Asia/Kolkata')::date AS d FROM package_bookings
          WHERE gym_id = ANY($1::int[]) AND status = 'paid' AND paid_at IS NOT NULL
         UNION ALL
         SELECT paid_inr::float8, (created_at AT TIME ZONE 'Asia/Kolkata')::date FROM member_bills
          WHERE gym_id = ANY($1::int[]) AND paid_inr > 0)
       SELECT COALESCE(sum(amt) FILTER (WHERE d >= $2::date), 0) AS cur,
              COALESCE(sum(amt) FILTER (WHERE d >= $3::date AND d < $2::date), 0) AS prev FROM t`,
      [ids, monthStart, prevStart],
    ),
    safeRows<{ cur: string; prev: string }>(
      `SELECT count(*) FILTER (WHERE a.date >= $2) AS cur, count(*) FILTER (WHERE a.date >= $3 AND a.date < $2) AS prev
         FROM pt_attendance a JOIN pt_memberships m ON m.id = a.membership_id
        WHERE m.gym_id = ANY($1::int[]) AND a.date >= $3`,
      [ids, monthStart, prevStart],
    ),
    pool.query<{ mobile: string }>(
      `SELECT DISTINCT mobile FROM (
         SELECT right(regexp_replace(mobile, '[^0-9]', '', 'g'), 10) AS mobile FROM staff_member_checkins
          WHERE gym_id = ANY($1::int[]) AND checked_in_at >= now() - interval '30 days'
         UNION ALL
         SELECT right(regexp_replace(COALESCE(u.mobile, ''), '[^0-9]', '', 'g'), 10) FROM checkins c JOIN users u ON u.id = c.user_id
          WHERE c.gym_id = ANY($1::int[]) AND c.checked_in_at >= now() - interval '30 days') x
        WHERE length(mobile) = 10`,
      [ids],
    ),
    recentActivity(ids, 8),
  ]);

  const current = rows.filter((r) => CURRENT.has(r.renewalStatus));
  const onHold = current.filter((r) => isHold(r.membership.status)).length;
  const active = current.length - onHold;
  const expired = rows.filter((r) => r.renewalStatus === "expired").length;
  const newIn = (from: string, to: string | null) =>
    rows.filter((r) => r.membershipCount <= 1 && r.membership.startDate && r.membership.startDate >= from && (to === null || r.membership.startDate < to)).length;
  const newCur = newIn(monthStart, null);
  const newPrev = newIn(prevStart, monthStart);
  const revCur = Math.round(Number(revenue.rows[0]?.cur ?? 0));
  const revPrev = Math.round(Number(revenue.rows[0]?.prev ?? 0));
  const ptCur = Number(pt[0]?.cur ?? 0);
  const ptPrev = Number(pt[0]?.prev ?? 0);
  const seenSet = new Set(seen.rows.map((r) => r.mobile));
  const visiting = current.filter((r) => seenSet.has(last10(r.mobile))).length;
  const utilization = current.length > 0 ? Math.round((visiting / current.length) * 100) : null;

  const data = {
    gym: { id: gym.id, name: gym.name },
    today,
    month: monthLabel,
    activeMembers: { value: active, trend: null as number | null },
    ptSessions: { value: ptCur, trend: trend(ptCur, ptPrev) },
    revenue: { value: revCur, trend: trend(revCur, revPrev) },
    newMembers: { value: newCur, trend: trend(newCur, newPrev) },
    overview: { active, onHold, expired, total: active + onHold + expired },
    utilization: { value: utilization, target: req.franchisee!.utilization_target, visitors30d: visiting },
    overallGrowth: trend(revCur, revPrev),
    recentActivity: activity,
  };
  homeCache.set(key, { at: Date.now(), data });
  res.json(data);
});

type Activity = { kind: string; title: string; detail: string; at: string };

async function recentActivity(ids: number[], limit: number): Promise<Activity[]> {
  const parts = await Promise.all([
    safeRows<{ title: string; detail: string; at: Date }>(
      `SELECT CASE WHEN bill_type = 'package' THEN 'Membership billed' ELSE 'Service billed' END AS title,
              member_name || ' • ₹' || round(total_inr)::text AS detail, created_at AS at
         FROM member_bills WHERE gym_id = ANY($1::int[]) ORDER BY created_at DESC LIMIT $2`,
      [ids, limit],
    ).then((r) => r.map((x) => ({ kind: "bill", ...x }))),
    safeRows<{ title: string; detail: string; at: Date }>(
      `SELECT 'New Member Enrolled' AS title, member_name || ' • ' || package_name AS detail, paid_at AS at
         FROM package_bookings WHERE gym_id = ANY($1::int[]) AND status = 'paid' AND paid_at IS NOT NULL
        ORDER BY paid_at DESC LIMIT $2`,
      [ids, limit],
    ).then((r) => r.map((x) => ({ kind: "enrolment", ...x }))),
    safeRows<{ title: string; detail: string; at: Date }>(
      `SELECT 'PT Session Completed' AS title, m.member_name || ' • ' || m.staff_name AS detail, a.created_at AS at
         FROM pt_attendance a JOIN pt_memberships m ON m.id = a.membership_id
        WHERE m.gym_id = ANY($1::int[]) ORDER BY a.created_at DESC LIMIT $2`,
      [ids, limit],
    ).then((r) => r.map((x) => ({ kind: "pt", ...x }))),
    safeRows<{ title: string; detail: string; at: Date }>(
      `SELECT 'Diet Plan Issued' AS title, p.title || ' • ' || p.staff_name AS detail, p.created_at AS at
         FROM member_diet_plans p JOIN staff s ON s.id = p.staff_id
        WHERE s.gym_id = ANY($1::int[]) ORDER BY p.created_at DESC LIMIT $2`,
      [ids, limit],
    ).then((r) => r.map((x) => ({ kind: "diet", ...x }))),
    safeRows<{ title: string; detail: string; at: Date }>(
      `SELECT CASE status WHEN 'completed' THEN 'Appointment Completed' WHEN 'cancelled' THEN 'Appointment Cancelled' ELSE 'Appointment Booked' END AS title,
              member_name || ' • ' || service AS detail, COALESCE(completed_at, cancelled_at, created_at) AS at
         FROM member_service_assignments WHERE gym_id = ANY($1::int[])
        ORDER BY COALESCE(completed_at, cancelled_at, created_at) DESC LIMIT $2`,
      [ids, limit],
    ).then((r) => r.map((x) => ({ kind: "appointment", ...x }))),
    safeRows<{ title: string; detail: string; at: Date }>(
      `SELECT CASE WHEN status = 'completed' THEN 'Maintenance Completed' ELSE 'Maintenance Raised' END AS title,
              title AS detail, COALESCE(completed_at, created_at) AS at
         FROM maintenance_requests WHERE gym_id = ANY($1::int[])
        ORDER BY COALESCE(completed_at, created_at) DESC LIMIT $2`,
      [ids, limit],
    ).then((r) => r.map((x) => ({ kind: "maintenance", ...x }))),
  ]);
  return parts
    .flat()
    .filter((a) => a.at)
    .map((a) => ({ kind: a.kind, title: a.title, detail: a.detail ?? "", at: new Date(a.at).toISOString() }))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
}

// ───────────────────────── Section drill-downs ─────────────────────────

const SERVICE_LABEL: Record<string, string> = {
  bca: "BCA Report", assessment: "Physical Assessment", gt: "General Trainer", pt: "Personal Trainer",
  dietician: "Dietician", physio: "Physiotherapist", gx: "GX class",
};

async function appointments(gymId: number, services: string[] | null) {
  return safeRows<Record<string, unknown>>(
    `SELECT a.id, a.member_name AS "memberName", a.mobile, a.service, a.class_name AS "className", a.status,
            a.scheduled_at AS "scheduledAt", COALESCE(s.name, '') AS "staffName"
       FROM member_service_assignments a LEFT JOIN staff s ON s.id = a.staff_id
      WHERE a.gym_id = $1 AND ($2::text[] IS NULL OR a.service = ANY($2::text[]))
      ORDER BY (a.status IN ('pending','confirmed')) DESC, a.scheduled_at DESC LIMIT 200`,
    [gymId, services],
  ).then((r) => r.map((x) => ({ ...x, serviceLabel: SERVICE_LABEL[String(x.service)] ?? String(x.service) })));
}

router.get("/franchise/section/:key", requireFranchisee, async (req: FranchiseReq, res): Promise<void> => {
  const gym = await pickGym(req, res);
  if (!gym) return;
  const key = String(req.params.key);
  const { monthStart } = istMonthBounds();

  switch (key) {
    case "members": {
      const rows = await members(gym);
      const list = rows
        .map((r) => ({
          name: r.name,
          mobile: r.mobile,
          planName: r.membership.planName,
          startDate: r.membership.startDate,
          expiryDate: r.membership.expiryDate,
          daysRemaining: r.daysRemaining,
          status: r.renewalStatus === "expired"
            ? "expired"
            : CURRENT.has(r.renewalStatus) && isHold(r.membership.status) ? "on_hold"
            : CURRENT.has(r.renewalStatus) ? (r.renewalStatus === "active" ? "active" : "expiring") : r.renewalStatus,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      res.json({ gym: { id: gym.id, name: gym.name }, rows: list });
      return;
    }
    case "appointments": {
      res.json({ gym: { id: gym.id, name: gym.name }, rows: await appointments(gym.id, null) });
      return;
    }
    case "team": {
      const [staff, leaves, present] = await Promise.all([
        safeRows<Record<string, unknown>>(
          `SELECT id, name, COALESCE(staff_category, '') AS category, is_active AS "isActive", COALESCE(employee_code, '') AS "employeeCode"
             FROM staff WHERE gym_id = $1 AND archived_at IS NULL ORDER BY is_active DESC, name`,
          [gym.id],
        ),
        safeRows<Record<string, unknown>>(
          `SELECT id, staff_name AS "staffName", staff_category AS category, leave_date::text AS "leaveDate", reason, status
             FROM staff_leave_requests WHERE gym_id = $1 ORDER BY leave_date DESC LIMIT 60`,
          [gym.id],
        ),
        safeRows<{ staff_id: number }>(
          `SELECT DISTINCT staff_id FROM kiosk_staff_attendance WHERE gym_id = $1
             AND (checked_in_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date`,
          [gym.id],
        ),
      ]);
      const here = new Set(present.map((p) => p.staff_id));
      res.json({
        gym: { id: gym.id, name: gym.name },
        rows: staff.map((s) => ({ ...s, presentToday: here.has(Number(s.id)) })),
        leaves,
      });
      return;
    }
    case "pt": {
      const [plans, trainers] = await Promise.all([
        safeRows<Record<string, unknown>>(
          `SELECT id, member_name AS "memberName", mobile, staff_name AS "trainerName", package_name AS "packageName",
                  original_sessions AS "sessions", start_date AS "startDate", end_date AS "endDate", amount_paid_inr AS "amountInr",
                  (SELECT count(*)::int FROM pt_attendance a WHERE a.membership_id = m.id) AS "delivered"
             FROM pt_memberships m WHERE gym_id = $1 ORDER BY (end_date >= to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')) DESC, start_date DESC LIMIT 200`,
          [gym.id],
        ),
        safeRows<Record<string, unknown>>(
          `SELECT m.staff_name AS "trainerName",
                  count(DISTINCT m.id) FILTER (WHERE m.end_date >= to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD'))::int AS "activeClients",
                  count(a.id) FILTER (WHERE a.date >= $2)::int AS "sessionsThisMonth"
             FROM pt_memberships m LEFT JOIN pt_attendance a ON a.membership_id = m.id
            WHERE m.gym_id = $1 GROUP BY m.staff_name ORDER BY 2 DESC, 1`,
          [gym.id, monthStart],
        ),
      ]);
      res.json({ gym: { id: gym.id, name: gym.name }, rows: plans, trainers });
      return;
    }
    case "diet": {
      const [appts, plans, clients] = await Promise.all([
        appointments(gym.id, ["dietician"]),
        safeRows<Record<string, unknown>>(
          `SELECT p.id, p.title, p.staff_name AS "staffName", p.member_phone AS mobile, p.created_at AS "createdAt"
             FROM member_diet_plans p JOIN staff s ON s.id = p.staff_id WHERE s.gym_id = $1 ORDER BY p.created_at DESC LIMIT 100`,
          [gym.id],
        ),
        safeRows<{ n: number }>(`SELECT count(*)::int AS n FROM diet_clients WHERE gym_id = $1`, [gym.id]),
      ]);
      res.json({ gym: { id: gym.id, name: gym.name }, rows: appts, plans, clients: clients[0]?.n ?? 0 });
      return;
    }
    case "physio": {
      res.json({ gym: { id: gym.id, name: gym.name }, rows: await appointments(gym.id, ["physio"]) });
      return;
    }
    case "operations": {
      const rows = await safeRows<Record<string, unknown>>(
        `SELECT r.id, r.title, r.kind, r.priority, r.status, r.zone, r.due_date::text AS "dueDate",
                r.created_at AS "createdAt", r.completed_at AS "completedAt", COALESCE(s.name, '') AS "assignedTo"
           FROM maintenance_requests r LEFT JOIN staff s ON s.id = r.assigned_staff_id
          WHERE r.gym_id = $1 ORDER BY (r.status <> 'completed') DESC, r.created_at DESC LIMIT 200`,
        [gym.id],
      );
      res.json({ gym: { id: gym.id, name: gym.name }, rows });
      return;
    }
    case "reports": {
      const [monthly, collections] = await Promise.all([
        pool.query<{ month: string; revenue: string; bills: string }>(
          `WITH t AS (
             SELECT amount_inr::float8 AS amt, paid_at AS at FROM package_bookings
              WHERE gym_id = $1 AND status = 'paid' AND paid_at IS NOT NULL
             UNION ALL
             SELECT paid_inr::float8, created_at FROM member_bills WHERE gym_id = $1 AND paid_inr > 0)
           SELECT to_char(date_trunc('month', at AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM') AS month,
                  round(sum(amt))::text AS revenue, count(*)::text AS bills
             FROM t WHERE at >= (date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') - interval '5 months') AT TIME ZONE 'Asia/Kolkata'
            GROUP BY 1 ORDER BY 1`,
          [gym.id],
        ),
        listPaymentCollections({ gymId: gym.id, staffId: null, limit: 100, showIncentive: false }),
      ]);
      res.json({
        gym: { id: gym.id, name: gym.name },
        monthly: monthly.rows.map((m) => ({ month: m.month, revenue: Number(m.revenue), bills: Number(m.bills) })),
        rows: collections.map((c) => ({
          id: `${c.kind}-${c.id}`, memberName: c.memberName, packageName: c.packageName, amountInr: c.amountInr,
          paidAt: c.paidAt, salesExecutive: c.salesExecutive, paymentModes: c.paymentModes, financeStatus: c.financeStatus,
        })),
      });
      return;
    }
    case "activity": {
      res.json({ gym: { id: gym.id, name: gym.name }, rows: await recentActivity([gym.id], 60) });
      return;
    }
    default:
      res.status(404).json({ error: "Unknown section" });
  }
});

export default router;
