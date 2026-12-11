import { Router, type IRouter, type Request, type Response } from "express";
import { db, gymsTable, pool } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requirePartner, requirePartnerPerm } from "../lib/partnerAuth";
import { loadStaffOrUnauthorized } from "../lib/staffAuth";
import { buildClientRenewalsDashboard, type RenewalGym } from "../lib/clientRenewalStore";
import { ensureCheckinsTable } from "./staffMemberCheckins";

/**
 * Dashboard "branch pulse" tiles for the staff Sales 360 and partner dashboards:
 * today's check-ins, ongoing PT trials, memberships expiring in 7 days, and irregular
 * clients (current members with no check-in for IRREGULAR_DAYS days).
 */
const router: IRouter = Router();
const IRREGULAR_DAYS = 14;
const LIST_LIMIT = 100;
const OPEN_LEAD = ["new", "contacted", "qualified"];

type Pulse = {
  checkinsToday: number;
  ongoingPtTrials: { count: number; rows: Array<{ id: number; name: string; mobile: string; gymName: string; preferredDate: string; status: string; createdAt: string }> };
  expiringSoon: { count: number; rows: Array<{ name: string; mobile: string; gymName: string; planName: string; expiryDate: string | null; daysRemaining: number | null }> };
  irregular: { count: number; days: number; byGym?: Record<string, number>; rows: Array<{ name: string; mobile: string; gymName: string; lastCheckinAt: string | null }> };
};

const last10 = (value: string) => value.replace(/\D/g, "").slice(-10);

export async function buildPulse(gyms: RenewalGym[], irregularDays = IRREGULAR_DAYS): Promise<Pulse> {
  const gymIds = gyms.map((gym) => gym.id);
  const empty: Pulse = { checkinsToday: 0, ongoingPtTrials: { count: 0, rows: [] }, expiringSoon: { count: 0, rows: [] }, irregular: { count: 0, days: irregularDays, rows: [] } };
  if (gymIds.length === 0) return empty;
  await ensureCheckinsTable();

  const [checkinsToday, trials, lastSeen, renewals] = await Promise.all([
    pool.query<{ n: string }>(
      `SELECT (SELECT count(*) FROM staff_member_checkins WHERE gym_id = ANY($1::int[])
                 AND (checked_in_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date)
            + (SELECT count(*) FROM checkins WHERE gym_id = ANY($1::int[])
                 AND (checked_in_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date) AS n`,
      [gymIds],
    ),
    pool.query<{ id: number; name: string; phone: string; gym_id: number; preferred_date: string; status: string; created_at: Date }>(
      `SELECT id, name, phone, gym_id, preferred_date, status, created_at FROM leads
        WHERE gym_id = ANY($1::int[]) AND status = ANY($2::text[])
          AND (class_name = 'Trial session'
               OR (partner_enquiry->>'serviceName' ILIKE '%personal%' AND COALESCE(partner_enquiry->>'trialType', 'none') <> 'none'))
        ORDER BY created_at DESC`,
      [gymIds, OPEN_LEAD],
    ),
    pool.query<{ gym_id: number; mobile: string; at: Date }>(
      `SELECT gym_id, mobile, max(at) AS at FROM (
         SELECT gym_id, mobile, checked_in_at AS at FROM staff_member_checkins WHERE gym_id = ANY($1::int[])
         UNION ALL
         SELECT c.gym_id, right(regexp_replace(COALESCE(u.mobile, ''), '[^0-9]', '', 'g'), 10), c.checked_in_at
           FROM checkins c JOIN users u ON u.id = c.user_id WHERE c.gym_id = ANY($1::int[])
       ) x WHERE length(mobile) = 10 GROUP BY gym_id, mobile`,
      [gymIds],
    ),
    buildClientRenewalsDashboard({ gyms, status: "all", view: "current", page: 1, pageSize: 50_000 }),
  ]);

  const gymName = new Map(gyms.map((gym) => [gym.id, gym.name]));
  const seen = new Map(lastSeen.rows.map((row) => [`${row.gym_id}:${row.mobile}`, row.at]));
  const current = renewals.rows.filter((row) => ["active", "expiring_today", "expiring_1_7", "expiring_8_15", "expiring_16_30"].includes(row.renewalStatus));
  const expiring = current
    .filter((row) => row.renewalStatus === "expiring_today" || row.renewalStatus === "expiring_1_7")
    .sort((a, b) => (a.daysRemaining ?? 0) - (b.daysRemaining ?? 0));
  const cutoff = Date.now() - irregularDays * 86_400_000;
  const irregular = current
    .map((row) => ({ row, at: seen.get(`${row.gymId}:${last10(row.mobile)}`) ?? null }))
    .filter(({ row, at }) => last10(row.mobile).length === 10 && (!at || at.getTime() < cutoff))
    .sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));

  return {
    checkinsToday: Number(checkinsToday.rows[0]?.n ?? 0),
    ongoingPtTrials: {
      count: trials.rows.length,
      rows: trials.rows.slice(0, LIST_LIMIT).map((row) => ({
        id: row.id, name: row.name, mobile: row.phone, gymName: gymName.get(row.gym_id) ?? "",
        preferredDate: row.preferred_date, status: row.status, createdAt: row.created_at.toISOString(),
      })),
    },
    expiringSoon: {
      count: expiring.length,
      rows: expiring.slice(0, LIST_LIMIT).map((row) => ({
        name: row.name, mobile: row.mobile, gymName: row.gymName, planName: row.membership.planName,
        expiryDate: row.membership.expiryDate, daysRemaining: row.daysRemaining,
      })),
    },
    irregular: {
      count: irregular.length,
      days: irregularDays,
      byGym: irregular.reduce<Record<string, number>>((acc, { row }) => {
        acc[row.gymName] = (acc[row.gymName] ?? 0) + 1;
        return acc;
      }, {}),
      rows: irregular.slice(0, LIST_LIMIT).map(({ row, at }) => ({
        name: row.name, mobile: row.mobile, gymName: row.gymName, lastCheckinAt: at ? at.toISOString() : null,
      })),
    },
  };
}

export const gymColumns = { id: gymsTable.id, name: gymsTable.name, slug: gymsTable.slug, area: gymsTable.area, yoactivBranchId: gymsTable.yoactivBranchId };
export const toRenewalGym = (gym: { id: number; name: string; slug: string; area: string | null; yoactivBranchId: number | null }): RenewalGym =>
  ({ id: gym.id, name: gym.name.trim(), slug: gym.slug, area: gym.area?.trim() || gym.name.trim(), yoactivBranchId: gym.yoactivBranchId });

router.get("/staff/branch-pulse", async (req: Request, res: Response): Promise<void> => {
  const staff = await loadStaffOrUnauthorized(req, res);
  if (!staff) return;
  if (staff.gymId === null) {
    res.status(403).json({ error: "No branch assigned to this account" });
    return;
  }
  const gyms = await db.select(gymColumns).from(gymsTable).where(eq(gymsTable.id, staff.gymId));
  res.json(await buildPulse(gyms.map(toRenewalGym)));
});

router.get("/partner/branch-pulse", requirePartner, requirePartnerPerm("bookings"), async (req: Request, res: Response): Promise<void> => {
  const partnerId = req.session.partnerId!;
  const gyms = await db.select(gymColumns).from(gymsTable).where(eq(gymsTable.ownerPartnerId, partnerId));
  res.json(await buildPulse(gyms.map(toRenewalGym)));
});

export default router;
