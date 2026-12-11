import { Router, type IRouter, type Request, type Response } from "express";
import { pool } from "@workspace/db";
import { hasStaffPermission, loadStaffOrUnauthorized } from "../lib/staffAuth";
import { ensureMemberBillsTable } from "../lib/memberBills";
import { ensureSalesMemberProfilesTable } from "../lib/salesMemberProfiles";

/**
 * Front-desk member check-in by branch staff (Action Centre "Check in member").
 * Members come from the branch-local GYMCO directory (profiles, bills, purchases), keyed by
 * last-10 mobile; one check-in per member per branch per IST day (DB unique index).
 */
const router: IRouter = Router();

let ensured: Promise<void> | null = null;
export function ensureCheckinsTable(): Promise<void> {
  ensured ??= (async () => {
    await pool.query(`CREATE TABLE IF NOT EXISTS staff_member_checkins (
      id serial PRIMARY KEY,
      gym_id integer NOT NULL,
      mobile text NOT NULL,
      member_name text NOT NULL DEFAULT '',
      checked_in_by_staff_id integer NOT NULL,
      checked_in_at timestamptz NOT NULL DEFAULT now()
    )`);
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS staff_member_checkins_once_per_day
      ON staff_member_checkins (gym_id, mobile, ((checked_in_at AT TIME ZONE 'Asia/Kolkata')::date))`);
  })().catch((error) => { ensured = null; throw error; });
  return ensured;
}

/** Branch-local directory (same sources as /staff/member-directory), newest name per mobile. */
const DIRECTORY_CTE = `WITH candidates AS (
    SELECT mobile, COALESCE(NULLIF(trim(profile->>'name'), ''), '') AS name, updated_at AS at, 0 AS priority
      FROM sales_member_profiles WHERE gym_id = $1
    UNION ALL SELECT mobile, member_name, created_at, 1 FROM member_bills WHERE gym_id = $1
    UNION ALL SELECT mobile, member_name, created_at, 2 FROM package_bookings WHERE gym_id = $1 AND status IN ('pending', 'paid')
    UNION ALL SELECT mobile, member_name, created_at, 3 FROM trainer_bookings WHERE gym_id = $1 AND status IN ('pending', 'paid')
  ), directory AS (
    SELECT DISTINCT ON (m) m AS mobile, COALESCE(NULLIF(name, ''), 'Member') AS name
      FROM (SELECT right(regexp_replace(COALESCE(mobile, ''), '[^0-9]', '', 'g'), 10) AS m, name, at, priority FROM candidates) c
     WHERE length(m) = 10
     ORDER BY m, priority ASC, at DESC NULLS LAST
  )`;

const TODAY = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;

async function staffForCheckins(req: Request, res: Response) {
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return null;
  if (!hasStaffPermission(staff.permissions, "clients.manage")) {
    res.status(403).json({ error: "Permission denied", required: "clients.manage" });
    return null;
  }
  if (staff.gymId === null) {
    res.status(403).json({ error: "A branch must be assigned to this staff account" });
    return null;
  }
  await Promise.all([ensureCheckinsTable(), ensureMemberBillsTable(), ensureSalesMemberProfilesTable()]);
  return { ...staff, gymId: staff.gymId };
}

router.get("/staff/member-checkins/search", async (req: Request, res: Response): Promise<void> => {
  const staff = await staffForCheckins(req, res);
  if (!staff) return;
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 60) : "";
  const digits = q.replace(/\D/g, "");
  if (q.length < 2) {
    res.json([]);
    return;
  }
  const result = await pool.query(
    `${DIRECTORY_CTE}
     SELECT d.mobile, d.name, c.checked_in_at AS "checkedInAt"
       FROM directory d
       LEFT JOIN staff_member_checkins c
         ON c.gym_id = $1 AND c.mobile = d.mobile AND (c.checked_in_at AT TIME ZONE 'Asia/Kolkata')::date = ${TODAY}
      WHERE d.name ILIKE '%' || $2 || '%' ${digits.length >= 3 ? "OR d.mobile LIKE '%' || $3 || '%'" : ""}
      ORDER BY lower(d.name), d.mobile
      LIMIT 10`,
    digits.length >= 3 ? [staff.gymId, q.replace(/[%_\\]/g, ""), digits] : [staff.gymId, q.replace(/[%_\\]/g, "")],
  );
  res.json(result.rows);
});

router.get("/staff/member-checkins/today", async (req: Request, res: Response): Promise<void> => {
  const staff = await staffForCheckins(req, res);
  if (!staff) return;
  const result = await pool.query(
    `SELECT c.id, c.mobile, c.member_name AS "memberName", c.checked_in_at AS "checkedInAt",
            COALESCE(s.name, '') AS "checkedInBy"
       FROM staff_member_checkins c
       LEFT JOIN staff s ON s.id = c.checked_in_by_staff_id
      WHERE c.gym_id = $1 AND (c.checked_in_at AT TIME ZONE 'Asia/Kolkata')::date = ${TODAY}
      ORDER BY c.checked_in_at DESC
      LIMIT 200`,
    [staff.gymId],
  );
  res.json(result.rows);
});

router.post("/staff/member-checkins", async (req: Request, res: Response): Promise<void> => {
  const staff = await staffForCheckins(req, res);
  if (!staff) return;
  const mobile = String(req.body?.mobile ?? "").replace(/\D/g, "").slice(-10);
  if (mobile.length !== 10) {
    res.status(400).json({ error: "Choose a member to check in." });
    return;
  }
  const member = await pool.query<{ name: string }>(
    `${DIRECTORY_CTE} SELECT name FROM directory WHERE mobile = $2`,
    [staff.gymId, mobile],
  );
  if (!member.rows[0]) {
    res.status(404).json({ error: "This member is not registered at your branch." });
    return;
  }
  try {
    const inserted = await pool.query(
      `INSERT INTO staff_member_checkins (gym_id, mobile, member_name, checked_in_by_staff_id)
       VALUES ($1, $2, $3, $4)
       RETURNING id, mobile, member_name AS "memberName", checked_in_at AS "checkedInAt"`,
      [staff.gymId, mobile, member.rows[0].name, staff.id],
    );
    res.status(201).json(inserted.rows[0]);
  } catch (error) {
    if ((error as { code?: string })?.code === "23505") {
      res.status(409).json({ error: `${member.rows[0].name} is already checked in today.` });
      return;
    }
    throw error;
  }
});

export default router;
