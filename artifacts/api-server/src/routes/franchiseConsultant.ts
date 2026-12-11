import { Router, type IRouter, type NextFunction, type Request, type Response } from "express";
import { pool } from "@workspace/db";
import { z } from "zod/v4";

import { hashPassword, requireAdmin, STAFF_SESSION_MAX_AGE_MS, verifyPassword } from "../lib/adminAuth";

/**
 * Franchise Consultants: admin-created logins for the franchise-development team. Each
 * consultant works their own pipeline of prospective franchise partners (leads) and logs
 * every touchpoint as an activity (meetings, presentations, proposals, site visits,
 * business cases, messages). All reads and writes are scoped to the signed-in consultant.
 */
declare module "express-session" {
  interface SessionData {
    franchiseConsultantId?: number;
  }
}

const router: IRouter = Router();

let ensured: Promise<void> | null = null;
export function ensureFranchiseConsultantTables(): Promise<void> {
  ensured ??= pool
    .query(`
      CREATE TABLE IF NOT EXISTS franchise_consultants (
        id serial PRIMARY KEY,
        name text NOT NULL,
        username text NOT NULL,
        email text NOT NULL DEFAULT '',
        mobile text NOT NULL DEFAULT '',
        designation text NOT NULL DEFAULT 'Franchise Consultant',
        city text NOT NULL DEFAULT '',
        monthly_target integer NOT NULL DEFAULT 15,
        password_hash text NOT NULL,
        is_active boolean NOT NULL DEFAULT true,
        last_login_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS franchise_consultants_username_unique ON franchise_consultants (lower(username));
      CREATE UNIQUE INDEX IF NOT EXISTS franchise_consultants_email_unique ON franchise_consultants (lower(email)) WHERE email <> '';
      CREATE TABLE IF NOT EXISTS fc_leads (
        id serial PRIMARY KEY,
        consultant_id integer NOT NULL,
        name text NOT NULL,
        company text NOT NULL DEFAULT '',
        mobile text NOT NULL DEFAULT '',
        email text NOT NULL DEFAULT '',
        city text NOT NULL DEFAULT '',
        proposed_location text NOT NULL DEFAULT '',
        investment_budget numeric(14,2),
        source text NOT NULL DEFAULT 'other',
        stage text NOT NULL DEFAULT 'new',
        deal_value numeric(14,2),
        next_follow_up date,
        notes text NOT NULL DEFAULT '',
        won_at timestamptz,
        lost_reason text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS fc_leads_consultant_idx ON fc_leads (consultant_id, stage);
      CREATE TABLE IF NOT EXISTS fc_activities (
        id serial PRIMARY KEY,
        consultant_id integer NOT NULL,
        lead_id integer NOT NULL,
        kind text NOT NULL,
        title text NOT NULL,
        detail text NOT NULL DEFAULT '',
        status text NOT NULL DEFAULT 'scheduled',
        scheduled_at timestamptz,
        data jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS fc_activities_consultant_idx ON fc_activities (consultant_id, kind, created_at DESC);
      CREATE INDEX IF NOT EXISTS fc_activities_lead_idx ON fc_activities (lead_id);
    `)
    .then(() => undefined)
    .catch((error) => {
      ensured = null;
      throw error;
    });
  return ensured;
}

// ───────────────────────── Shared vocab ─────────────────────────

export const FC_STAGES = ["new", "discussion", "presentation", "proposal_sent", "site_visit", "negotiation", "won", "lost"] as const;
export const FC_KINDS = ["meeting", "call", "presentation", "proposal", "site_visit", "business_case", "message", "note"] as const;
export const FC_STATUSES = ["scheduled", "in_progress", "completed", "sent", "accepted", "rejected", "cancelled"] as const;
export const FC_SOURCES = ["referral", "website", "social", "event", "walk_in", "cold_call", "advertisement", "other"] as const;

/** Logging these activities moves a lead forward (never backward) to the matching stage. */
const KIND_STAGE: Partial<Record<(typeof FC_KINDS)[number], (typeof FC_STAGES)[number]>> = {
  meeting: "discussion",
  call: "discussion",
  presentation: "presentation",
  proposal: "proposal_sent",
  site_visit: "site_visit",
};
const stageRank = (s: string) => FC_STAGES.indexOf(s as (typeof FC_STAGES)[number]);

const isUnique = (e: unknown) =>
  (e as { code?: string })?.code === "23505" || (e as { cause?: { code?: string } })?.cause?.code === "23505";
const firstIssue = (e: z.ZodError) => e.issues[0]?.message ?? "Invalid details";
const intId = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

// ───────────────────────── Admin management ─────────────────────────

type ConsultantRow = {
  id: number;
  name: string;
  username: string;
  email: string;
  mobile: string;
  designation: string;
  city: string;
  monthly_target: number;
  password_hash: string;
  is_active: boolean;
  last_login_at: Date | null;
  created_at: Date;
};

const publicConsultant = (r: ConsultantRow) => ({
  id: r.id,
  name: r.name,
  username: r.username,
  email: r.email,
  mobile: r.mobile,
  designation: r.designation,
  city: r.city,
  monthlyTarget: r.monthly_target,
  isActive: r.is_active,
  lastLoginAt: r.last_login_at ? r.last_login_at.toISOString() : null,
  createdAt: r.created_at.toISOString(),
});

const usernameSchema = z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/, "Username may use letters, numbers, . _ -");
const mobileSchema = z.string().trim().regex(/^\+?[0-9 -]{10,15}$/, "Enter a valid mobile number");
const consultantCreate = z.object({
  name: z.string().trim().min(2, "Enter the consultant's name").max(120),
  username: usernameSchema,
  email: z.string().trim().toLowerCase().email("Enter a valid email").max(160),
  mobile: mobileSchema,
  designation: z.string().trim().max(80).optional().default("Franchise Consultant"),
  city: z.string().trim().max(80).optional().default(""),
  monthlyTarget: z.number().int().min(1).max(1000).optional().default(15),
  password: z.string().min(6, "Password must be at least 6 characters").max(100),
});
const consultantUpdate = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  username: usernameSchema.optional(),
  email: z.string().trim().toLowerCase().email().max(160).optional(),
  mobile: mobileSchema.optional(),
  designation: z.string().trim().max(80).optional(),
  city: z.string().trim().max(80).optional(),
  monthlyTarget: z.number().int().min(1).max(1000).optional(),
  isActive: z.boolean().optional(),
});
const DUP = "That username or email is already used by another franchise consultant.";

router.get("/admin/franchise-consultants", requireAdmin, async (_req, res): Promise<void> => {
  await ensureFranchiseConsultantTables();
  const { rows } = await pool.query<ConsultantRow & { leads: number; open_leads: number; won_month: number }>(
    `SELECT c.*,
            (SELECT count(*)::int FROM fc_leads l WHERE l.consultant_id = c.id) AS leads,
            (SELECT count(*)::int FROM fc_leads l WHERE l.consultant_id = c.id AND l.stage NOT IN ('won','lost')) AS open_leads,
            (SELECT count(*)::int FROM fc_leads l WHERE l.consultant_id = c.id AND l.stage = 'won'
               AND l.won_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS won_month
       FROM franchise_consultants c ORDER BY c.id`,
  );
  res.json(rows.map((r) => ({ ...publicConsultant(r), stats: { leads: r.leads, openLeads: r.open_leads, wonThisMonth: r.won_month } })));
});

router.post("/admin/franchise-consultants", requireAdmin, async (req, res): Promise<void> => {
  await ensureFranchiseConsultantTables();
  const parsed = consultantCreate.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstIssue(parsed.error) });
    return;
  }
  const b = parsed.data;
  try {
    const { rows } = await pool.query<ConsultantRow>(
      `INSERT INTO franchise_consultants (name, username, email, mobile, designation, city, monthly_target, password_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [b.name, b.username, b.email, b.mobile, b.designation || "Franchise Consultant", b.city, b.monthlyTarget, await hashPassword(b.password)],
    );
    res.status(201).json(publicConsultant(rows[0]!));
  } catch (e) {
    if (isUnique(e)) {
      res.status(409).json({ error: DUP });
      return;
    }
    throw e;
  }
});

router.patch("/admin/franchise-consultants/:id", requireAdmin, async (req, res): Promise<void> => {
  await ensureFranchiseConsultantTables();
  const id = intId(req.params.id);
  const parsed = consultantUpdate.safeParse(req.body);
  if (!id || !parsed.success) {
    res.status(400).json({ error: parsed.success ? "Invalid id" : firstIssue(parsed.error) });
    return;
  }
  const b = parsed.data;
  try {
    const { rows } = await pool.query<ConsultantRow>(
      `UPDATE franchise_consultants SET
         name = COALESCE($2::text, name),
         username = COALESCE($3::text, username),
         email = COALESCE($4::text, email),
         mobile = COALESCE($5::text, mobile),
         designation = COALESCE($6::text, designation),
         city = COALESCE($7::text, city),
         monthly_target = COALESCE($8::int, monthly_target),
         is_active = COALESCE($9::boolean, is_active)
       WHERE id = $1 RETURNING *`,
      [id, b.name ?? null, b.username ?? null, b.email ?? null, b.mobile ?? null, b.designation ?? null, b.city ?? null, b.monthlyTarget ?? null, b.isActive ?? null],
    );
    if (!rows[0]) {
      res.status(404).json({ error: "Consultant not found" });
      return;
    }
    res.json(publicConsultant(rows[0]));
  } catch (e) {
    if (isUnique(e)) {
      res.status(409).json({ error: DUP });
      return;
    }
    throw e;
  }
});

router.post("/admin/franchise-consultants/:id/reset-password", requireAdmin, async (req, res): Promise<void> => {
  await ensureFranchiseConsultantTables();
  const id = intId(req.params.id);
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!id || password.length < 6) {
    res.status(400).json({ error: "Password must be at least 6 characters." });
    return;
  }
  const r = await pool.query(`UPDATE franchise_consultants SET password_hash = $2 WHERE id = $1`, [id, await hashPassword(password)]);
  if (!r.rowCount) {
    res.status(404).json({ error: "Consultant not found" });
    return;
  }
  res.json({ ok: true });
});

router.delete("/admin/franchise-consultants/:id", requireAdmin, async (req, res): Promise<void> => {
  await ensureFranchiseConsultantTables();
  const id = intId(req.params.id);
  const r = await pool.query(`DELETE FROM franchise_consultants WHERE id = $1`, [id]);
  if (!r.rowCount) {
    res.status(404).json({ error: "Consultant not found" });
    return;
  }
  // Their pipeline goes with them; nothing else references these rows.
  await pool.query(`DELETE FROM fc_activities WHERE consultant_id = $1`, [id]);
  await pool.query(`DELETE FROM fc_leads WHERE consultant_id = $1`, [id]);
  res.json({ ok: true });
});

// ───────────────────────── Consultant auth ─────────────────────────

const failures = new Map<string, { n: number; until: number }>();
const FAIL_LIMIT = 10;
const FAIL_WINDOW_MS = 15 * 60_000;

const profileOf = (r: ConsultantRow) => {
  const p = publicConsultant(r);
  return { id: p.id, name: p.name, username: p.username, email: p.email, mobile: p.mobile, designation: p.designation, city: p.city, monthlyTarget: p.monthlyTarget };
};

router.post("/fc/login", async (req: Request, res: Response): Promise<void> => {
  await ensureFranchiseConsultantTables();
  const ip = req.ip ?? "unknown";
  const f = failures.get(ip);
  if (f && f.until > Date.now() && f.n >= FAIL_LIMIT) {
    res.status(429).json({ error: "Too many attempts. Please try again in a few minutes." });
    return;
  }
  const identifier = typeof req.body?.identifier === "string" ? req.body.identifier.trim().toLowerCase() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!identifier || !password) {
    res.status(400).json({ error: "Enter your username, email or mobile, and your password." });
    return;
  }
  const digits = identifier.replace(/\D/g, "").slice(-10);
  const { rows } = await pool.query<ConsultantRow>(
    `SELECT * FROM franchise_consultants
      WHERE lower(username) = $1 OR (email <> '' AND lower(email) = $1)
         OR (length($2) = 10 AND right(regexp_replace(mobile, '[^0-9]', '', 'g'), 10) = $2)
      ORDER BY id LIMIT 1`,
    [identifier, digits],
  );
  const row = rows[0];
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    const cur = f && f.until > Date.now() ? f : { n: 0, until: Date.now() + FAIL_WINDOW_MS };
    failures.set(ip, { n: cur.n + 1, until: cur.until });
    res.status(401).json({ error: "Invalid login details or password" });
    return;
  }
  if (!row.is_active) {
    res.status(403).json({ error: "This consultant account is disabled. Contact Iconic Fitness admin." });
    return;
  }
  failures.delete(ip);
  req.session.regenerate((err) => {
    if (err) {
      res.status(500).json({ error: "Login failed" });
      return;
    }
    req.session.franchiseConsultantId = row.id;
    req.session.cookie.maxAge = STAFF_SESSION_MAX_AGE_MS;
    req.session.save(async (saveErr) => {
      if (saveErr) {
        res.status(500).json({ error: "Login failed" });
        return;
      }
      await pool.query(`UPDATE franchise_consultants SET last_login_at = now() WHERE id = $1`, [row.id]).catch(() => undefined);
      res.json(profileOf(row));
    });
  });
});

router.post("/fc/logout", (req: Request, res: Response): void => {
  delete req.session.franchiseConsultantId;
  req.session.save(() => res.json({ ok: true }));
});

type FcReq = Request & { consultant?: ConsultantRow };

async function requireConsultant(req: FcReq, res: Response, next: NextFunction): Promise<void> {
  const id = req.session.franchiseConsultantId;
  if (!id) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  await ensureFranchiseConsultantTables();
  const { rows } = await pool.query<ConsultantRow>(`SELECT * FROM franchise_consultants WHERE id = $1`, [id]);
  const row = rows[0];
  if (!row || !row.is_active) {
    delete req.session.franchiseConsultantId;
    res.status(401).json({ error: row ? "This consultant account is disabled." : "Account no longer exists" });
    return;
  }
  req.consultant = row;
  next();
}

router.get("/fc/me", requireConsultant, (req: FcReq, res): void => {
  res.json(profileOf(req.consultant!));
});

router.post("/fc/me/password", requireConsultant, async (req: FcReq, res): Promise<void> => {
  const current = typeof req.body?.current === "string" ? req.body.current : "";
  const next = typeof req.body?.next === "string" ? req.body.next : "";
  if (next.length < 6) {
    res.status(400).json({ error: "New password must be at least 6 characters." });
    return;
  }
  if (!(await verifyPassword(current, req.consultant!.password_hash))) {
    res.status(400).json({ error: "Current password is incorrect." });
    return;
  }
  await pool.query(`UPDATE franchise_consultants SET password_hash = $2 WHERE id = $1`, [req.consultant!.id, await hashPassword(next)]);
  res.json({ ok: true });
});

// ───────────────────────── Home dashboard ─────────────────────────

const pct = (cur: number, prev: number): number | null => (prev > 0 ? Math.round(((cur - prev) / prev) * 100) : cur > 0 ? 100 : null);
const MONTH_SQL = `date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')`;

router.get("/fc/home", requireConsultant, async (req: FcReq, res): Promise<void> => {
  const c = req.consultant!;
  const [counts, pipeline, recent, alerts] = await Promise.all([
    pool.query<Record<string, number>>(
      `WITH b AS (SELECT ${MONTH_SQL} AS cur, ${MONTH_SQL} - interval '1 month' AS prev)
       SELECT
         (SELECT count(*)::int FROM fc_leads WHERE consultant_id = $1) AS total_leads,
         (SELECT count(*)::int FROM fc_leads, b WHERE consultant_id = $1 AND (created_at AT TIME ZONE 'Asia/Kolkata') >= b.cur) AS leads_cur,
         (SELECT count(*)::int FROM fc_leads, b WHERE consultant_id = $1 AND (created_at AT TIME ZONE 'Asia/Kolkata') >= b.prev AND (created_at AT TIME ZONE 'Asia/Kolkata') < b.cur) AS leads_prev,
         (SELECT count(*)::int FROM fc_activities, b WHERE consultant_id = $1 AND kind = 'site_visit' AND status <> 'cancelled'
            AND (COALESCE(scheduled_at, created_at) AT TIME ZONE 'Asia/Kolkata') >= b.cur) AS visits_cur,
         (SELECT count(*)::int FROM fc_activities, b WHERE consultant_id = $1 AND kind = 'site_visit' AND status <> 'cancelled'
            AND (COALESCE(scheduled_at, created_at) AT TIME ZONE 'Asia/Kolkata') >= b.prev AND (COALESCE(scheduled_at, created_at) AT TIME ZONE 'Asia/Kolkata') < b.cur) AS visits_prev,
         (SELECT count(*)::int FROM fc_leads, b WHERE consultant_id = $1 AND stage = 'won' AND (won_at AT TIME ZONE 'Asia/Kolkata') >= b.cur) AS won_cur,
         (SELECT count(*)::int FROM fc_leads, b WHERE consultant_id = $1 AND stage = 'won' AND (won_at AT TIME ZONE 'Asia/Kolkata') >= b.prev AND (won_at AT TIME ZONE 'Asia/Kolkata') < b.cur) AS won_prev`,
      [c.id],
    ),
    pool.query<{ stage: string; n: number }>(
      `SELECT stage, count(*)::int AS n FROM fc_leads WHERE consultant_id = $1 GROUP BY stage`,
      [c.id],
    ),
    pool.query(
      `SELECT a.id, a.kind, a.title, a.status, a.lead_id AS "leadId", l.name AS "leadName", l.company,
              a.scheduled_at AS "scheduledAt", a.created_at AS "createdAt"
         FROM fc_activities a JOIN fc_leads l ON l.id = a.lead_id
        WHERE a.consultant_id = $1
        ORDER BY GREATEST(a.updated_at, a.created_at) DESC LIMIT 5`,
      [c.id],
    ),
    pool.query<{ due_activities: number; due_followups: number }>(
      `SELECT
         (SELECT count(*)::int FROM fc_activities WHERE consultant_id = $1 AND status IN ('scheduled','in_progress')
            AND scheduled_at IS NOT NULL AND scheduled_at <= now() + interval '24 hours') AS due_activities,
         (SELECT count(*)::int FROM fc_leads WHERE consultant_id = $1 AND stage NOT IN ('won','lost')
            AND next_follow_up IS NOT NULL AND next_follow_up <= (now() AT TIME ZONE 'Asia/Kolkata')::date) AS due_followups`,
      [c.id],
    ),
  ]);
  const k = counts.rows[0]!;
  const by = new Map(pipeline.rows.map((r) => [r.stage, r.n]));
  const g = (...s: string[]) => s.reduce((t, x) => t + (by.get(x) ?? 0), 0);
  const groups = {
    inDiscussion: g("new", "discussion", "presentation"),
    proposalSent: g("proposal_sent"),
    siteVisit: g("site_visit"),
    nearClosure: g("negotiation"),
  };
  res.json({
    profile: profileOf(c),
    totalLeads: { value: k.total_leads, trend: pct(k.leads_cur, k.leads_prev), thisMonth: k.leads_cur },
    siteVisits: { value: k.visits_cur, trend: pct(k.visits_cur, k.visits_prev) },
    dealsClosed: { value: k.won_cur, trend: pct(k.won_cur, k.won_prev) },
    pipeline: { ...groups, open: groups.inDiscussion + groups.proposalSent + groups.siteVisit + groups.nearClosure, won: g("won"), lost: g("lost") },
    target: { achieved: k.won_cur, target: c.monthly_target },
    alerts: alerts.rows[0]!.due_activities + alerts.rows[0]!.due_followups,
    recentActivity: recent.rows,
  });
});

// ───────────────────────── Leads ─────────────────────────

const money = z.union([z.number(), z.null()]).optional();
const dateStr = z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date"), z.null(), z.literal("")]).optional();
const leadBody = z.object({
  name: z.string().trim().min(2, "Enter the prospect's name").max(120),
  company: z.string().trim().max(160).optional().default(""),
  mobile: z.string().trim().max(20).optional().default(""),
  email: z.union([z.string().trim().toLowerCase().email("Enter a valid email").max(160), z.literal("")]).optional().default(""),
  city: z.string().trim().max(80).optional().default(""),
  proposedLocation: z.string().trim().max(200).optional().default(""),
  investmentBudget: money,
  source: z.enum(FC_SOURCES).optional().default("other"),
  stage: z.enum(FC_STAGES).optional().default("new"),
  dealValue: money,
  nextFollowUp: dateStr,
  notes: z.string().trim().max(4000).optional().default(""),
  lostReason: z.string().trim().max(500).optional().default(""),
});
const leadPatch = leadBody.partial();

const LEAD_COLS = `id, name, company, mobile, email, city, proposed_location AS "proposedLocation",
  investment_budget::float8 AS "investmentBudget", source, stage, deal_value::float8 AS "dealValue",
  next_follow_up::text AS "nextFollowUp", notes, won_at AS "wonAt", lost_reason AS "lostReason",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

router.get("/fc/leads", requireConsultant, async (req: FcReq, res): Promise<void> => {
  const stage = typeof req.query.stage === "string" && (FC_STAGES as readonly string[]).includes(req.query.stage) ? req.query.stage : null;
  const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
  const { rows } = await pool.query(
    `SELECT ${LEAD_COLS},
            (SELECT count(*)::int FROM fc_activities a WHERE a.lead_id = fc_leads.id) AS "activityCount",
            (SELECT max(GREATEST(a.updated_at, a.created_at)) FROM fc_activities a WHERE a.lead_id = fc_leads.id) AS "lastActivityAt"
       FROM fc_leads
      WHERE consultant_id = $1
        AND ($2::text IS NULL OR stage = $2::text)
        AND ($3::text = '' OR lower(name || ' ' || company || ' ' || mobile || ' ' || city || ' ' || proposed_location) LIKE '%' || $3::text || '%')
      ORDER BY (stage IN ('won','lost')), next_follow_up NULLS LAST, updated_at DESC
      LIMIT 500`,
    [req.consultant!.id, stage, q],
  );
  res.json({ rows });
});

router.post("/fc/leads", requireConsultant, async (req: FcReq, res): Promise<void> => {
  const parsed = leadBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstIssue(parsed.error) });
    return;
  }
  const b = parsed.data;
  const { rows } = await pool.query(
    `INSERT INTO fc_leads (consultant_id, name, company, mobile, email, city, proposed_location, investment_budget, source, stage,
                           deal_value, next_follow_up, notes, lost_reason, won_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::date,$13,$14, CASE WHEN $10 = 'won' THEN now() END)
     RETURNING ${LEAD_COLS}`,
    [req.consultant!.id, b.name, b.company, b.mobile, b.email, b.city, b.proposedLocation, b.investmentBudget ?? null, b.source, b.stage,
      b.dealValue ?? null, b.nextFollowUp || null, b.notes, b.lostReason],
  );
  res.status(201).json(rows[0]);
});

async function ownLead(consultantId: number, leadId: number | null) {
  if (!leadId) return null;
  const { rows } = await pool.query(`SELECT ${LEAD_COLS} FROM fc_leads WHERE id = $1 AND consultant_id = $2`, [leadId, consultantId]);
  return (rows[0] as Record<string, unknown> | undefined) ?? null;
}

const ACT_COLS = `a.id, a.lead_id AS "leadId", a.kind, a.title, a.detail, a.status, a.scheduled_at AS "scheduledAt", a.data,
  a.created_at AS "createdAt", a.updated_at AS "updatedAt"`;

router.get("/fc/leads/:id", requireConsultant, async (req: FcReq, res): Promise<void> => {
  const lead = await ownLead(req.consultant!.id, intId(req.params.id));
  if (!lead) {
    res.status(404).json({ error: "Lead not found" });
    return;
  }
  const { rows } = await pool.query(
    `SELECT ${ACT_COLS} FROM fc_activities a WHERE a.lead_id = $1 AND a.consultant_id = $2 ORDER BY COALESCE(a.scheduled_at, a.created_at) DESC`,
    [lead.id, req.consultant!.id],
  );
  res.json({ lead, activities: rows });
});

router.patch("/fc/leads/:id", requireConsultant, async (req: FcReq, res): Promise<void> => {
  const id = intId(req.params.id);
  const parsed = leadPatch.safeParse(req.body);
  if (!id || !parsed.success) {
    res.status(400).json({ error: parsed.success ? "Invalid id" : firstIssue(parsed.error) });
    return;
  }
  const raw = (req.body ?? {}) as Record<string, unknown>;
  const b = parsed.data;
  // Only fields the client actually sent are changed; `has` lets money/date fields be cleared with null.
  const has = (k: string) => Object.prototype.hasOwnProperty.call(raw, k);
  const { rows } = await pool.query(
    `UPDATE fc_leads SET
       name = COALESCE($3::text, name),
       company = COALESCE($4::text, company),
       mobile = COALESCE($5::text, mobile),
       email = COALESCE($6::text, email),
       city = COALESCE($7::text, city),
       proposed_location = COALESCE($8::text, proposed_location),
       investment_budget = CASE WHEN $9::boolean THEN $10::numeric ELSE investment_budget END,
       source = COALESCE($11::text, source),
       won_at = CASE WHEN $12::text = 'won' AND stage <> 'won' THEN now()
                     WHEN $12::text IS NOT NULL AND $12::text <> 'won' THEN NULL ELSE won_at END,
       stage = COALESCE($12::text, stage),
       deal_value = CASE WHEN $13::boolean THEN $14::numeric ELSE deal_value END,
       next_follow_up = CASE WHEN $15::boolean THEN $16::date ELSE next_follow_up END,
       notes = COALESCE($17::text, notes),
       lost_reason = COALESCE($18::text, lost_reason),
       updated_at = now()
     WHERE id = $1 AND consultant_id = $2
     RETURNING ${LEAD_COLS}`,
    [id, req.consultant!.id, b.name ?? null, has("company") ? b.company : null, has("mobile") ? b.mobile : null, has("email") ? b.email : null,
      has("city") ? b.city : null, has("proposedLocation") ? b.proposedLocation : null, has("investmentBudget"), b.investmentBudget ?? null,
      has("source") ? b.source : null, has("stage") ? b.stage : null, has("dealValue"), b.dealValue ?? null,
      has("nextFollowUp"), b.nextFollowUp || null, has("notes") ? b.notes : null, has("lostReason") ? b.lostReason : null],
  );
  if (!rows[0]) {
    res.status(404).json({ error: "Lead not found" });
    return;
  }
  res.json(rows[0]);
});

router.delete("/fc/leads/:id", requireConsultant, async (req: FcReq, res): Promise<void> => {
  const id = intId(req.params.id);
  const r = await pool.query(`DELETE FROM fc_leads WHERE id = $1 AND consultant_id = $2`, [id, req.consultant!.id]);
  if (!r.rowCount) {
    res.status(404).json({ error: "Lead not found" });
    return;
  }
  await pool.query(`DELETE FROM fc_activities WHERE lead_id = $1 AND consultant_id = $2`, [id, req.consultant!.id]);
  res.json({ ok: true });
});

// ───────────────────────── Activities ─────────────────────────

const dataSchema = z
  .record(z.string().max(40), z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]))
  .refine((d) => Object.keys(d).length <= 40, "Too many details")
  .optional()
  .default({});
const tsSchema = z.union([z.iso.datetime({ offset: true }), z.null(), z.literal("")]).optional();
const activityBody = z.object({
  leadId: z.number().int().positive("Pick a lead"),
  kind: z.enum(FC_KINDS),
  title: z.string().trim().min(2, "Enter a title").max(200),
  detail: z.string().trim().max(4000).optional().default(""),
  status: z.enum(FC_STATUSES).optional().default("scheduled"),
  scheduledAt: tsSchema,
  data: dataSchema,
});
const activityPatch = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  detail: z.string().trim().max(4000).optional(),
  status: z.enum(FC_STATUSES).optional(),
  scheduledAt: tsSchema,
  data: dataSchema.optional(),
});

router.get("/fc/activities", requireConsultant, async (req: FcReq, res): Promise<void> => {
  const kinds = typeof req.query.kind === "string"
    ? req.query.kind.split(",").filter((k) => (FC_KINDS as readonly string[]).includes(k))
    : [];
  const leadId = intId(req.query.leadId);
  const { rows } = await pool.query(
    `SELECT ${ACT_COLS}, l.name AS "leadName", l.company, l.stage AS "leadStage"
       FROM fc_activities a JOIN fc_leads l ON l.id = a.lead_id
      WHERE a.consultant_id = $1
        AND (cardinality($2::text[]) = 0 OR a.kind = ANY($2::text[]))
        AND ($3::int IS NULL OR a.lead_id = $3::int)
      ORDER BY (a.status IN ('scheduled','in_progress')) DESC, COALESCE(a.scheduled_at, a.created_at) DESC
      LIMIT 500`,
    [req.consultant!.id, kinds, leadId],
  );
  res.json({ rows });
});

router.post("/fc/activities", requireConsultant, async (req: FcReq, res): Promise<void> => {
  const parsed = activityBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstIssue(parsed.error) });
    return;
  }
  const b = parsed.data;
  const lead = await ownLead(req.consultant!.id, b.leadId);
  if (!lead) {
    res.status(404).json({ error: "Lead not found" });
    return;
  }
  const { rows } = await pool.query(
    `INSERT INTO fc_activities (consultant_id, lead_id, kind, title, detail, status, scheduled_at, data)
     VALUES ($1,$2,$3,$4,$5,$6,$7::timestamptz,$8::jsonb)
     RETURNING id, lead_id AS "leadId", kind, title, detail, status, scheduled_at AS "scheduledAt", data, created_at AS "createdAt"`,
    [req.consultant!.id, b.leadId, b.kind, b.title, b.detail, b.status, b.scheduledAt || null, JSON.stringify(b.data)],
  );
  // Move the lead forward in the pipeline when this touchpoint implies a later stage.
  const target = KIND_STAGE[b.kind];
  const current = String(lead.stage);
  if (target && b.status !== "cancelled" && current !== "won" && current !== "lost" && stageRank(target) > stageRank(current)) {
    await pool.query(`UPDATE fc_leads SET stage = $3, updated_at = now() WHERE id = $1 AND consultant_id = $2`, [b.leadId, req.consultant!.id, target]);
  } else {
    await pool.query(`UPDATE fc_leads SET updated_at = now() WHERE id = $1 AND consultant_id = $2`, [b.leadId, req.consultant!.id]);
  }
  res.status(201).json(rows[0]);
});

router.patch("/fc/activities/:id", requireConsultant, async (req: FcReq, res): Promise<void> => {
  const id = intId(req.params.id);
  const parsed = activityPatch.safeParse(req.body);
  if (!id || !parsed.success) {
    res.status(400).json({ error: parsed.success ? "Invalid id" : firstIssue(parsed.error) });
    return;
  }
  const b = parsed.data;
  const hasSchedule = Object.prototype.hasOwnProperty.call(req.body ?? {}, "scheduledAt");
  const { rows } = await pool.query(
    `UPDATE fc_activities SET
       title = COALESCE($3::text, title),
       detail = COALESCE($4::text, detail),
       status = COALESCE($5::text, status),
       scheduled_at = CASE WHEN $6::boolean THEN $7::timestamptz ELSE scheduled_at END,
       data = COALESCE($8::jsonb, data),
       updated_at = now()
     WHERE id = $1 AND consultant_id = $2
     RETURNING id, lead_id AS "leadId", kind, title, detail, status, scheduled_at AS "scheduledAt", data`,
    [id, req.consultant!.id, b.title ?? null, b.detail ?? null, b.status ?? null, hasSchedule, b.scheduledAt || null, b.data ? JSON.stringify(b.data) : null],
  );
  if (!rows[0]) {
    res.status(404).json({ error: "Activity not found" });
    return;
  }
  res.json(rows[0]);
});

router.delete("/fc/activities/:id", requireConsultant, async (req: FcReq, res): Promise<void> => {
  const r = await pool.query(`DELETE FROM fc_activities WHERE id = $1 AND consultant_id = $2`, [intId(req.params.id), req.consultant!.id]);
  if (!r.rowCount) {
    res.status(404).json({ error: "Activity not found" });
    return;
  }
  res.json({ ok: true });
});

// ───────────────────────── Reports ─────────────────────────

router.get("/fc/reports", requireConsultant, async (req: FcReq, res): Promise<void> => {
  const c = req.consultant!;
  const [monthly, bySource, byStage, totals] = await Promise.all([
    pool.query<{ month: string; leads: number; visits: number; proposals: number; won: number; value: number }>(
      `WITH m AS (
         SELECT generate_series(${MONTH_SQL} - interval '5 months', ${MONTH_SQL}, interval '1 month') AS start
       )
       SELECT to_char(m.start, 'YYYY-MM') AS month,
              (SELECT count(*)::int FROM fc_leads l WHERE l.consultant_id = $1
                 AND (l.created_at AT TIME ZONE 'Asia/Kolkata') >= m.start AND (l.created_at AT TIME ZONE 'Asia/Kolkata') < m.start + interval '1 month') AS leads,
              (SELECT count(*)::int FROM fc_activities a WHERE a.consultant_id = $1 AND a.kind = 'site_visit' AND a.status <> 'cancelled'
                 AND (COALESCE(a.scheduled_at, a.created_at) AT TIME ZONE 'Asia/Kolkata') >= m.start
                 AND (COALESCE(a.scheduled_at, a.created_at) AT TIME ZONE 'Asia/Kolkata') < m.start + interval '1 month') AS visits,
              (SELECT count(*)::int FROM fc_activities a WHERE a.consultant_id = $1 AND a.kind = 'proposal' AND a.status <> 'cancelled'
                 AND (a.created_at AT TIME ZONE 'Asia/Kolkata') >= m.start AND (a.created_at AT TIME ZONE 'Asia/Kolkata') < m.start + interval '1 month') AS proposals,
              (SELECT count(*)::int FROM fc_leads l WHERE l.consultant_id = $1 AND l.stage = 'won'
                 AND (l.won_at AT TIME ZONE 'Asia/Kolkata') >= m.start AND (l.won_at AT TIME ZONE 'Asia/Kolkata') < m.start + interval '1 month') AS won,
              (SELECT COALESCE(sum(l.deal_value), 0)::float8 FROM fc_leads l WHERE l.consultant_id = $1 AND l.stage = 'won'
                 AND (l.won_at AT TIME ZONE 'Asia/Kolkata') >= m.start AND (l.won_at AT TIME ZONE 'Asia/Kolkata') < m.start + interval '1 month') AS value
         FROM m ORDER BY m.start`,
      [c.id],
    ),
    pool.query<{ source: string; leads: number; won: number }>(
      `SELECT source, count(*)::int AS leads, count(*) FILTER (WHERE stage = 'won')::int AS won
         FROM fc_leads WHERE consultant_id = $1 GROUP BY source ORDER BY leads DESC`,
      [c.id],
    ),
    pool.query<{ stage: string; leads: number; value: number }>(
      `SELECT stage, count(*)::int AS leads, COALESCE(sum(COALESCE(deal_value, investment_budget)), 0)::float8 AS value
         FROM fc_leads WHERE consultant_id = $1 GROUP BY stage`,
      [c.id],
    ),
    pool.query<{ leads: number; won: number; lost: number; won_value: number; pipeline_value: number }>(
      `SELECT count(*)::int AS leads,
              count(*) FILTER (WHERE stage = 'won')::int AS won,
              count(*) FILTER (WHERE stage = 'lost')::int AS lost,
              COALESCE(sum(deal_value) FILTER (WHERE stage = 'won'), 0)::float8 AS won_value,
              COALESCE(sum(COALESCE(deal_value, investment_budget)) FILTER (WHERE stage NOT IN ('won','lost')), 0)::float8 AS pipeline_value
         FROM fc_leads WHERE consultant_id = $1`,
      [c.id],
    ),
  ]);
  const t = totals.rows[0]!;
  const decided = t.won + t.lost;
  res.json({
    monthly: monthly.rows,
    bySource: bySource.rows,
    byStage: FC_STAGES.map((s) => byStage.rows.find((r) => r.stage === s) ?? { stage: s, leads: 0, value: 0 }),
    totals: {
      leads: t.leads,
      won: t.won,
      lost: t.lost,
      wonValue: t.won_value,
      pipelineValue: t.pipeline_value,
      conversionRate: decided > 0 ? Math.round((t.won / decided) * 100) : null,
    },
    monthlyTarget: c.monthly_target,
  });
});

export default router;
