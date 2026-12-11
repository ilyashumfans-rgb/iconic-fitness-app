import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { pool } from "@workspace/db";
import { loadStaffOrUnauthorized } from "../lib/staffAuth";
import { ensureKioskTables } from "../lib/kioskStore";
import { ensureHrmsTables } from "./hrms";
import { staffTargetBlock } from "./ptDashboard";
import { ensurePtConversionSchema } from "../lib/ptConversions";
import { ensureMemberServicesSchema } from "../lib/memberServices";

/**
 * Staff self-service for the mobile studio home: the signed-in employee's own
 * attendance, earnings, salary records, team and profile. Every query is keyed
 * on the session's staff id — nothing here reads another employee's data
 * except the same-branch team list (names, roles, checked-in flag only).
 */
const router = Router();

const IST_DAY = (col: string) => `to_char(${col} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`;
const istToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** Daily first-in / last-out from biometric punches + kiosk QR sessions. */
async function attendanceDays(staffId: number, days: number) {
  await ensureKioskTables();
  const { rows } = await pool.query(
    `WITH punches AS (
       SELECT occurred_at AS at, NULLIF(direction, '') AS dir, 'Biometric' AS src
         FROM biometric_staff_events WHERE staff_id = $1 AND occurred_at >= now() - ($2::int || ' days')::interval
       UNION ALL
       SELECT checked_in_at, 'in', 'QR kiosk' FROM kiosk_staff_attendance
         WHERE staff_id = $1 AND checked_in_at >= now() - ($2::int || ' days')::interval
       UNION ALL
       SELECT checked_out_at, 'out', 'QR kiosk' FROM kiosk_staff_attendance
         WHERE staff_id = $1 AND checked_out_at IS NOT NULL AND checked_out_at >= now() - ($2::int || ' days')::interval
     )
     SELECT ${IST_DAY("at")} AS date,
            min(at) FILTER (WHERE dir IS DISTINCT FROM 'out') AS "checkIn",
            CASE WHEN count(*) FILTER (WHERE dir = 'out') > 0 THEN max(at) FILTER (WHERE dir = 'out')
                 WHEN count(*) > 1 AND bool_and(dir IS NULL) THEN max(at) END AS "checkOut",
            count(*)::int AS punches,
            string_agg(DISTINCT src, ', ') AS source
       FROM punches GROUP BY 1 ORDER BY 1 DESC`,
    [staffId, days],
  );
  const now = Date.now();
  return rows.map((r: { date: string; checkIn: Date | null; checkOut: Date | null; punches: number; source: string }) => {
    const inMs = r.checkIn ? new Date(r.checkIn).getTime() : null;
    const outMs = r.checkOut ? new Date(r.checkOut).getTime() : null;
    const end = outMs ?? (r.date === istToday() ? now : null);
    return {
      date: r.date,
      checkIn: r.checkIn ? new Date(r.checkIn).toISOString() : null,
      checkOut: r.checkOut ? new Date(r.checkOut).toISOString() : null,
      workingMinutes: inMs !== null && end !== null && end > inMs ? Math.round((end - inMs) / 60000) : 0,
      punches: r.punches,
      source: r.source,
    };
  });
}

/** Own sales per IST day this month (desk bills + credited online purchases). */
async function dailySales(staffId: number, gymId: number | null) {
  const month = istToday().slice(0, 7);
  const start = `${month}-01`;
  const { rows } = await pool.query(
    `SELECT d AS date, SUM(amount)::float8 AS amount FROM (
       SELECT ${IST_DAY("created_at")} AS d, paid_inr AS amount FROM member_bills
         WHERE created_by_staff_id = $1 AND paid_inr > 0
           AND created_at >= ($2::date::timestamp AT TIME ZONE 'Asia/Kolkata')
       UNION ALL
       SELECT ${IST_DAY("paid_at")}, amount_inr FROM package_bookings
         WHERE status = 'paid' AND COALESCE(incentive_staff_id, enrolled_by_staff_id) = $1
           AND ($3::int IS NULL OR gym_id = $3)
           AND paid_at >= ($2::date::timestamp AT TIME ZONE 'Asia/Kolkata')
     ) x GROUP BY d ORDER BY d`,
    [staffId, start, gymId],
  ).catch(() => ({ rows: [] as { date: string; amount: number }[] }));
  return rows.map((r: { date: string; amount: number }) => ({ date: r.date, amountInr: Math.round(Number(r.amount) || 0) }));
}

router.get("/staff/self/overview", async (req: Request, res: Response): Promise<void> => {
  const me = await loadStaffOrUnauthorized(req, res);
  if (!me) return;
  await Promise.all([ensurePtConversionSchema(), ensureMemberServicesSchema()]);
  const today = istToday();
  const [attendance, sales, target, tasks, leaves] = await Promise.all([
    attendanceDays(me.id, 2),
    dailySales(me.id, me.gymId),
    me.gymId !== null ? staffTargetBlock(me.id, me.gymId).catch(() => null) : Promise.resolve(null),
    pool.query(
      `SELECT (SELECT count(*)::int FROM member_service_assignments WHERE staff_id = $1 AND status IN ('pending','confirmed'))
            + (SELECT count(*)::int FROM pt_conversions WHERE pt_staff_id = $1 AND status IN ('assigned','accepted')) AS open`,
      [me.id],
    ),
    pool.query(`SELECT count(*)::int AS pending FROM staff_leave_requests WHERE staff_id = $1 AND status = 'pending'`, [me.id]),
  ]);
  const todayRow = attendance.find((d) => d.date === today) ?? null;
  const monthInr = sales.reduce((t, d) => t + d.amountInr, 0);
  res.json({
    today,
    attendance: todayRow,
    earnings: {
      todayInr: sales.find((d) => d.date === today)?.amountInr ?? 0,
      monthInr,
      daily: sales,
      incentiveInr: target?.mine.incentiveEarningsInr ?? null,
    },
    target: target
      ? { month: target.month, targetInr: target.mine.targetInr, achievedInr: target.mine.paidSalesInr, achievementPct: target.mine.achievementPct }
      : null,
    openTasks: tasks.rows[0]?.open ?? 0,
    pendingLeaves: leaves.rows[0]?.pending ?? 0,
  });
});

router.get("/staff/self/attendance", async (req: Request, res: Response): Promise<void> => {
  const me = await loadStaffOrUnauthorized(req, res);
  if (!me) return;
  const days = Math.min(Math.max(Number(req.query.days) || 31, 1), 92);
  const [rows, leaves] = await Promise.all([
    attendanceDays(me.id, days),
    pool.query(`SELECT leave_date AS date, status FROM staff_leave_requests WHERE staff_id = $1 AND status = 'approved'
      AND leave_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date - $2::int ORDER BY leave_date DESC`, [me.id, days]),
  ]);
  res.json({ days: rows, approvedLeaves: leaves.rows.map((r: { date: string | Date }) => String(r.date instanceof Date ? r.date.toISOString().slice(0, 10) : r.date).slice(0, 10)) });
});

router.get("/staff/self/salary", async (req: Request, res: Response): Promise<void> => {
  const me = await loadStaffOrUnauthorized(req, res);
  if (!me) return;
  await ensureHrmsTables();
  const { rows } = await pool.query(
    `SELECT id, module, title, description, status, to_char(entry_date, 'YYYY-MM-DD') AS "entryDate", amount,
            created_at AS "createdAt"
       FROM hr_workforce_records WHERE employee_id = $1 AND module IN ('payroll','salary')
      ORDER BY COALESCE(entry_date, created_at::date) DESC, id DESC LIMIT 60`,
    [me.id],
  );
  res.json({ records: rows });
});

router.get("/staff/self/team", async (req: Request, res: Response): Promise<void> => {
  const me = await loadStaffOrUnauthorized(req, res);
  if (!me) return;
  if (me.gymId === null) { res.json({ team: [] }); return; }
  await ensureKioskTables();
  const { rows } = await pool.query(
    `SELECT s.id, s.name, s.staff_category AS category,
            (EXISTS (SELECT 1 FROM kiosk_staff_attendance k WHERE k.staff_id = s.id
               AND ${IST_DAY("k.checked_in_at")} = $2)
             OR EXISTS (SELECT 1 FROM biometric_staff_events b WHERE b.staff_id = s.id
               AND ${IST_DAY("b.occurred_at")} = $2)) AS "checkedInToday"
       FROM staff s WHERE s.gym_id = $1 AND s.is_active AND s.archived_at IS NULL ORDER BY s.name`,
    [me.gymId, istToday()],
  );
  res.json({ team: rows });
});

const profileInput = z.object({
  whatsappMobile: z.string().regex(/^\d{10}$/, "Enter a 10-digit mobile number.").or(z.literal("")),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")),
  address: z.string().trim().max(1200),
  emergencyContactName: z.string().trim().max(120),
  emergencyContactPhone: z.string().trim().max(32),
}).strict();

async function selfProfile(staffId: number) {
  await ensureHrmsTables();
  const { rows } = await pool.query(
    `SELECT s.id, s.name, s.email, s.username, s.employee_code AS "employeeCode", s.staff_category AS "staffCategory",
            s.whatsapp_mobile AS "whatsappMobile", s.gym_id AS "gymId", g.name AS "gymName",
            COALESCE(p.department, '') AS department, COALESCE(p.designation, '') AS designation,
            to_char(p.date_of_birth, 'YYYY-MM-DD') AS "dateOfBirth", COALESCE(p.address, '') AS address,
            COALESCE(p.emergency_contact_name, '') AS "emergencyContactName",
            COALESCE(p.emergency_contact_phone, '') AS "emergencyContactPhone",
            to_char(p.joining_date, 'YYYY-MM-DD') AS "joiningDate"
       FROM staff s LEFT JOIN gyms g ON g.id = s.gym_id LEFT JOIN hr_employee_profiles p ON p.staff_id = s.id
      WHERE s.id = $1`,
    [staffId],
  );
  return rows[0];
}

router.get("/staff/self/profile", async (req: Request, res: Response): Promise<void> => {
  const me = await loadStaffOrUnauthorized(req, res);
  if (!me) return;
  res.json(await selfProfile(me.id));
});

router.put("/staff/self/profile", async (req: Request, res: Response): Promise<void> => {
  const me = await loadStaffOrUnauthorized(req, res);
  if (!me) return;
  const parsed = profileInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check your profile details." }); return; }
  const v = parsed.data;
  await ensureHrmsTables();
  try {
    await pool.query(`UPDATE staff SET whatsapp_mobile = $2 WHERE id = $1`, [me.id, v.whatsappMobile || null]);
  } catch (error) {
    if ((error as { code?: string }).code === "23505") { res.status(409).json({ error: "That mobile number is already used by another staff account." }); return; }
    throw error;
  }
  await pool.query(
    `INSERT INTO hr_employee_profiles (staff_id, date_of_birth, address, emergency_contact_name, emergency_contact_phone)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (staff_id) DO UPDATE SET date_of_birth = EXCLUDED.date_of_birth, address = EXCLUDED.address,
       emergency_contact_name = EXCLUDED.emergency_contact_name,
       emergency_contact_phone = EXCLUDED.emergency_contact_phone, updated_at = now()`,
    [me.id, v.dateOfBirth || null, v.address, v.emergencyContactName, v.emergencyContactPhone],
  );
  res.json(await selfProfile(me.id));
});

export default router;
