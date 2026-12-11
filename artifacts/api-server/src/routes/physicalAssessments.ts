import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod/v4";
import { pool } from "@workspace/db";
import { loadStaffOrUnauthorized, requireStaffPermission } from "../lib/staffAuth";

/**
 * PT physical assessment records (Trainer PT dashboard). Opened from the
 * New member joining "Converted to PT" button with the member's details
 * prefilled; trainers record body measurements and fitness tests here.
 * Branch-scoped to the trainer's own gym. Table is created lazily.
 */
const router: IRouter = Router();

let schemaPromise: Promise<void> | null = null;
function ensureSchema() {
  schemaPromise ??= pool.query(`CREATE TABLE IF NOT EXISTS member_physical_assessments (
    id serial PRIMARY KEY,
    gym_id integer NOT NULL,
    staff_id integer NOT NULL,
    staff_name text NOT NULL DEFAULT '',
    source text NOT NULL DEFAULT '',
    source_id integer,
    member_name text NOT NULL,
    mobile text NOT NULL,
    package_name text NOT NULL DEFAULT '',
    assessed_on text NOT NULL,
    details jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS member_physical_assessments_gym_idx ON member_physical_assessments(gym_id, created_at DESC);`)
    .then(() => undefined)
    .catch((error) => { schemaPromise = null; throw error; });
  return schemaPromise;
}

const num = (min: number, max: number) => z.number().min(min).max(max).nullable().optional();
const text = (max: number) => z.string().trim().max(max).optional();
export const physicalAssessmentInput = z.object({
  source: z.string().trim().max(20).optional(),
  sourceId: z.number().int().positive().nullable().optional(),
  memberName: z.string().trim().min(2, "Enter the member name.").max(120),
  mobile: z.string().regex(/^\d{10}$/, "Enter a 10-digit mobile number."),
  packageName: text(200),
  assessedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  details: z.object({
    age: num(5, 110), gender: text(20), heightCm: num(80, 260), weightKg: num(20, 400),
    bodyFatPct: num(1, 80), muscleMassKg: num(1, 200), visceralFat: num(0, 60), bmrKcal: num(300, 6000),
    bodyWaterPct: num(10, 90), restingHr: num(20, 250), bloodPressure: text(20),
    chestCm: num(30, 250), waistCm: num(30, 250), hipCm: num(30, 250), armCm: num(10, 100), thighCm: num(10, 150),
    pushUps: num(0, 500), squats: num(0, 1000), plankSec: num(0, 3600), flexibilityCm: num(-50, 100),
    medicalHistory: text(1000), injuries: text(1000), goal: text(300), recommendedPackage: text(200),
    assignedGt: text(120), notes: text(2000),
  }).strict(),
}).strict();

router.get(
  "/staff/pt/physical-assessments",
  requireStaffPermission("pt.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const me = await loadStaffOrUnauthorized(req, res);
    if (!me) return;
    if (me.gymId === null) { res.status(403).json({ error: "A branch must be assigned to this staff account" }); return; }
    await ensureSchema();
    const rows = await pool.query(`SELECT id, member_name AS "memberName", mobile, package_name AS "packageName",
        assessed_on AS "assessedOn", staff_name AS "staffName", details, created_at AS "createdAt"
      FROM member_physical_assessments WHERE gym_id=$1 ORDER BY created_at DESC LIMIT 50`, [me.gymId]);
    res.json({ rows: rows.rows });
  },
);

router.post(
  "/staff/pt/physical-assessments",
  requireStaffPermission("pt.manage"),
  async (req: Request, res: Response): Promise<void> => {
    const me = await loadStaffOrUnauthorized(req, res);
    if (!me) return;
    if (me.gymId === null) { res.status(403).json({ error: "A branch must be assigned to this staff account" }); return; }
    const parsed = physicalAssessmentInput.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the assessment details." }); return; }
    const v = parsed.data;
    await ensureSchema();
    const row = (await pool.query(`INSERT INTO member_physical_assessments
        (gym_id, staff_id, staff_name, source, source_id, member_name, mobile, package_name, assessed_on, details)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [me.gymId, me.id, me.name, v.source ?? "", v.sourceId ?? null, v.memberName, v.mobile, v.packageName ?? "",
      v.assessedOn, JSON.stringify(v.details)])).rows[0];
    res.status(201).json({ id: row.id });
  },
);

export default router;
