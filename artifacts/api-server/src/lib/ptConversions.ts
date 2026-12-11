import { z } from "zod";
import { pool } from "@workspace/db";
import { GtOnboardingError, ensureGtOnboardingSchema, newJoinersSql } from "./gtOnboarding";
import { SERVICE_STAFF_CATEGORIES } from "./memberServices";

/**
 * "Converted to PT" handoff: the branch desk sends a new member to a PT
 * trainer, the trainer accepts (or declines), then completes the conversion
 * by billing the PT package. Completion creates the trainer's PT membership
 * (which drives sessions, revenue, incentive and daily check-ins) in the same
 * transaction. One open conversion per member. Table is created lazily.
 */
let schemaPromise: Promise<void> | null = null;
export function ensurePtConversionSchema(): Promise<void> {
  schemaPromise ??= pool.query(`CREATE TABLE IF NOT EXISTS pt_conversions (
    id serial PRIMARY KEY,
    gym_id integer NOT NULL,
    source text NOT NULL,
    source_id integer NOT NULL,
    member_name text NOT NULL,
    mobile text NOT NULL DEFAULT '',
    package_name text NOT NULL DEFAULT '',
    pt_staff_id integer NOT NULL,
    status text NOT NULL DEFAULT 'assigned',
    notes text NOT NULL DEFAULT '',
    decline_reason text NOT NULL DEFAULT '',
    created_by text NOT NULL,
    pt_membership_id integer,
    payment_mode text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    accepted_at timestamptz,
    completed_at timestamptz,
    declined_at timestamptz
  );
  CREATE UNIQUE INDEX IF NOT EXISTS pt_conversions_open_member_uniq
    ON pt_conversions(source, source_id) WHERE status IN ('assigned','accepted');
  CREATE INDEX IF NOT EXISTS pt_conversions_staff_idx ON pt_conversions(pt_staff_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS pt_conversions_gym_idx ON pt_conversions(gym_id, created_at DESC);`)
    .then(() => undefined)
    .catch((error) => { schemaPromise = null; throw error; });
  return schemaPromise;
}

export const ptConversionInput = z.object({
  source: z.string().trim().min(1).max(20),
  sourceId: z.number().int().positive(),
  ptStaffId: z.number().int().positive(),
  notes: z.string().trim().max(1000).optional(),
}).strict();

export const ptConversionDecline = z.object({
  reason: z.string().trim().min(2, "Enter a reason.").max(500),
}).strict();

export const PT_PAYMENT_MODES = ["cash", "upi", "card", "bank_transfer"] as const;
export const ptConversionComplete = z.object({
  packageName: z.string().trim().min(2, "Enter the PT package name.").max(200),
  durationDays: z.number().int().min(1, "Duration must be at least 1 day.").max(730),
  sessions: z.number().int().min(1, "Sessions must be at least 1.").max(1000),
  amountInr: z.number().int().min(1, "Enter the amount paid.").max(10_000_000),
  paymentMode: z.enum(PT_PAYMENT_MODES),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a start date."),
  notes: z.string().trim().max(1000).optional(),
}).strict();

const SELECT = `SELECT c.id, c.gym_id AS "gymId", g.name AS "gymName", c.source, c.source_id AS "sourceId",
    c.member_name AS "memberName", c.mobile, c.package_name AS "packageName",
    c.pt_staff_id AS "ptStaffId", s.name AS "ptStaffName", c.status, c.notes, c.decline_reason AS "declineReason",
    c.created_by AS "createdBy", c.pt_membership_id AS "ptMembershipId", c.payment_mode AS "paymentMode",
    c.created_at AS "createdAt", c.accepted_at AS "acceptedAt", c.completed_at AS "completedAt", c.declined_at AS "declinedAt",
    m.package_name AS "ptPackageName", m.amount_paid_inr AS "ptAmountInr", m.start_date AS "ptStartDate",
    m.end_date AS "ptEndDate", m.original_sessions AS "ptSessions",
    (SELECT count(*)::int FROM pt_attendance a WHERE a.membership_id = c.pt_membership_id) AS "checkIns",
    EXISTS (SELECT 1 FROM pt_attendance a WHERE a.membership_id = c.pt_membership_id
      AND a.date = to_char(now() AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD')) AS "checkedInToday"
  FROM pt_conversions c
  LEFT JOIN staff s ON s.id = c.pt_staff_id
  LEFT JOIN gyms g ON g.id = c.gym_id
  LEFT JOIN pt_memberships m ON m.id = c.pt_membership_id`;

async function notifyStaff(staffId: number | null, title: string, body: string, key: string) {
  if (!staffId) return;
  await pool.query(`INSERT INTO notifications(recipient_type,recipient_id,title,body,link,batch_id)
    VALUES('staff',$1,$2,$3,'/staff/pt',$4)`, [staffId, title, body, key]);
}
const creatorStaffId = (createdBy: string) => {
  const match = /^staff:(\d+)$/.exec(createdBy);
  return match ? Number(match[1]) : null;
};

/** Desk view: every conversion in the desk's branches (newest first). */
export async function listBranchConversions(gyms: number[]) {
  await ensurePtConversionSchema();
  return (await pool.query(`${SELECT} WHERE c.gym_id = ANY($1::integer[]) ORDER BY c.created_at DESC LIMIT 500`, [gyms])).rows;
}

/** Trainer view: conversions sent to this PT. */
export async function listTrainerConversions(staffId: number, gymId: number) {
  await ensurePtConversionSchema();
  return (await pool.query(`${SELECT} WHERE c.pt_staff_id = $1 AND c.gym_id = $2
    ORDER BY CASE c.status WHEN 'assigned' THEN 0 WHEN 'accepted' THEN 1 WHEN 'completed' THEN 2 ELSE 3 END,
      c.created_at DESC LIMIT 200`, [staffId, gymId])).rows;
}

export async function createPtConversion(gyms: number[], actor: string, input: z.infer<typeof ptConversionInput>) {
  await Promise.all([ensurePtConversionSchema(), ensureGtOnboardingSchema()]);
  const member = (await pool.query(newJoinersSql, [gyms])).rows
    .find((row) => row.source === input.source && row.sourceId === input.sourceId);
  if (!member) throw new GtOnboardingError(404, "New member not found in your branch.");
  const trainer = (await pool.query(`SELECT id, name FROM staff WHERE id=$1 AND gym_id=$2 AND is_active
    AND archived_at IS NULL AND staff_category = ANY($3::text[])`,
  [input.ptStaffId, member.gymId, SERVICE_STAFF_CATEGORIES.pt])).rows[0] as { id: number; name: string } | undefined;
  if (!trainer) throw new GtOnboardingError(400, "Choose an active PT trainer from this member's branch.");
  let id: number;
  try {
    id = (await pool.query(`INSERT INTO pt_conversions
      (gym_id, source, source_id, member_name, mobile, package_name, pt_staff_id, notes, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [member.gymId, input.source, input.sourceId, member.memberName, member.mobile ?? "", member.packageName ?? "",
      trainer.id, input.notes ?? "", actor])).rows[0].id;
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new GtOnboardingError(409, "This member already has an open PT conversion. Wait for the trainer or cancel it first.");
    }
    throw error;
  }
  await notifyStaff(trainer.id, "New PT conversion",
    `${member.memberName} (${member.gymName}) was converted to PT and assigned to you. Accept it in your PT dashboard.${input.notes ? ` Note: ${input.notes}` : ""}`,
    `pt-conversion:${id}:assigned`);
}

/** Desk cancels an open conversion (e.g. to reassign). */
export async function cancelPtConversion(gyms: number[], id: number) {
  await ensurePtConversionSchema();
  const row = (await pool.query(`UPDATE pt_conversions SET status='cancelled', declined_at=now()
    WHERE id=$1 AND gym_id = ANY($2::integer[]) AND status IN ('assigned','accepted')
    RETURNING pt_staff_id AS "ptStaffId", member_name AS "memberName"`, [id, gyms])).rows[0];
  if (!row) throw new GtOnboardingError(409, "Only open PT conversions can be cancelled.");
  await notifyStaff(row.ptStaffId, "PT conversion cancelled", `The branch cancelled the PT conversion for ${row.memberName}.`,
    `pt-conversion:${id}:cancelled`);
}

async function ownOpen(id: number, staffId: number, gymId: number, status: string) {
  const row = (await pool.query(`SELECT * FROM pt_conversions WHERE id=$1 AND pt_staff_id=$2 AND gym_id=$3`, [id, staffId, gymId])).rows[0];
  if (!row) throw new GtOnboardingError(404, "PT conversion not found.");
  if (row.status !== status) {
    throw new GtOnboardingError(409, status === "assigned" ? "This conversion was already handled." : "Accept this conversion first.");
  }
  return row as { created_by: string; member_name: string };
}

export async function acceptPtConversion(id: number, staff: { id: number; name: string; gymId: number }) {
  await ensurePtConversionSchema();
  const row = await ownOpen(id, staff.id, staff.gymId, "assigned");
  const updated = await pool.query(`UPDATE pt_conversions SET status='accepted', accepted_at=now()
    WHERE id=$1 AND status='assigned'`, [id]);
  if (!updated.rowCount) throw new GtOnboardingError(409, "This conversion was already handled.");
  await notifyStaff(creatorStaffId(row.created_by), "PT conversion accepted",
    `${staff.name} accepted ${row.member_name} as a PT client.`, `pt-conversion:${id}:accepted`);
}

export async function declinePtConversion(id: number, staff: { id: number; name: string; gymId: number }, reason: string) {
  await ensurePtConversionSchema();
  const row = await ownOpen(id, staff.id, staff.gymId, "assigned");
  const updated = await pool.query(`UPDATE pt_conversions SET status='declined', declined_at=now(), decline_reason=$2
    WHERE id=$1 AND status='assigned'`, [id, reason]);
  if (!updated.rowCount) throw new GtOnboardingError(409, "This conversion was already handled.");
  await notifyStaff(creatorStaffId(row.created_by), "PT conversion declined",
    `${staff.name} declined ${row.member_name}: ${reason}. Assign another PT trainer.`, `pt-conversion:${id}:declined`);
}

/** Bill the PT package: creates the trainer's PT membership and closes the conversion atomically. */
export async function completePtConversion(
  id: number,
  staff: { id: number; name: string; gymId: number },
  input: z.infer<typeof ptConversionComplete>,
) {
  await ensurePtConversionSchema();
  const client = await pool.connect();
  let done: { createdBy: string; memberName: string };
  try {
    await client.query("BEGIN");
    const row = (await client.query(`SELECT c.*, g.name AS gym_name FROM pt_conversions c LEFT JOIN gyms g ON g.id = c.gym_id
      WHERE c.id=$1 AND c.pt_staff_id=$2 AND c.gym_id=$3 FOR UPDATE OF c`, [id, staff.id, staff.gymId])).rows[0];
    if (!row) throw new GtOnboardingError(404, "PT conversion not found.");
    if (row.status !== "accepted") throw new GtOnboardingError(409, row.status === "completed" ? "This conversion is already billed." : "Accept this conversion first.");
    const notes = [`PT conversion #${id} · paid by ${input.paymentMode.replace("_", " ")}`, input.notes].filter(Boolean).join(" · ");
    const membership = (await client.query(`INSERT INTO pt_memberships
      (source, staff_id, staff_name, member_name, membership_id, mobile, gym_id, gym_name, package_name,
       duration_days, original_sessions, amount_paid_inr, payment_status, start_date, end_date, notes)
      VALUES ('manual',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'paid',$12::text,
        to_char(($12::text::date + ($9::int - 1)), 'YYYY-MM-DD'),$13)
      RETURNING id`,
    [staff.id, staff.name, row.member_name, `${row.source}-${row.source_id}`, row.mobile, row.gym_id, row.gym_name ?? "",
      input.packageName, input.durationDays, input.sessions, input.amountInr, input.startDate, notes])).rows[0];
    await client.query(`UPDATE pt_conversions SET status='completed', completed_at=now(), pt_membership_id=$2, payment_mode=$3
      WHERE id=$1`, [id, membership.id, input.paymentMode]);
    await client.query("COMMIT");
    done = { createdBy: row.created_by, memberName: row.member_name };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await notifyStaff(creatorStaffId(done.createdBy), "PT conversion completed",
    `${staff.name} billed ${done.memberName} for ${input.packageName} (₹${input.amountInr.toLocaleString("en-IN")}).`,
    `pt-conversion:${id}:completed`);
}
