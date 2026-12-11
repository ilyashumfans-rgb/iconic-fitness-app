import { z } from "zod";
import type { PoolClient } from "pg";
import { pool } from "@workspace/db";
import { resolveGymSchedule } from "./resolveGymSchedule";
import { changeGtAssignment, ensureGtOnboardingSchema, GtOnboardingError, newJoinersSql } from "./gtOnboarding";
import { logger } from "./logger";

// New-member service appointments (CRM workflow): GT, PT, dietician and
// physiotherapist appointments with a date/time, plus GX class bookings.
// Status flow: pending → confirmed → completed, or cancelled at any open step.
// GT/PT appointments also set the onboarding trainer while onboarding has not
// started, so the existing approve-and-start flow keeps working.
// Staff availability (weekly hours + slot length) drives bookable time slots.

export const MEMBER_SERVICES = ["bca", "assessment", "gt", "pt", "dietician", "physio", "gx"] as const;
// BCA report and physical assessment may be booked with or without a named trainer.
export const STAFF_OPTIONAL_SERVICES: readonly MemberService[] = ["bca", "assessment"];
export type MemberService = (typeof MEMBER_SERVICES)[number];
export const OPEN_STATUSES = ["pending", "confirmed"];

export const SERVICE_STAFF_CATEGORIES: Record<Exclude<MemberService, "gx">, string[]> = {
  bca: ["general_trainer", "pt_trainer", "self_experts"],
  assessment: ["general_trainer", "pt_trainer", "self_experts"],
  gt: ["general_trainer", "self_experts"],
  pt: ["pt_trainer", "self_experts"],
  dietician: ["dietician"],
  physio: ["physiotherapist"],
};
const ALL_SERVICE_CATEGORIES = [...new Set(Object.values(SERVICE_STAFF_CATEGORIES).flat())];

export const SERVICE_LABELS: Record<MemberService, string> = {
  bca: "BCA Report",
  assessment: "Physical Assessment",
  gt: "General Trainer",
  pt: "Personal Trainer",
  dietician: "Dietician",
  physio: "Physiotherapist",
  gx: "GX class",
};

const isoWhen = z.string().datetime({ offset: true });
export const memberServiceInput = z.object({
  source: z.string().min(1).max(20),
  sourceId: z.number().int().positive(),
  version: z.number().int().nonnegative(),
  service: z.enum(MEMBER_SERVICES),
  staffId: z.number().int().positive().optional(),
  scheduledAt: isoWhen,
  className: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(1000).optional(),
  /** BCA report / physical assessment already taken: record it straight as completed at this time. */
  completedAt: isoWhen.optional(),
}).strict();
export type MemberServiceInput = z.infer<typeof memberServiceInput>;

export const memberServiceAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("confirm") }),
  z.object({ action: z.literal("complete"), note: z.string().trim().max(1000).optional(), completedAt: isoWhen.optional() }),
  z.object({ action: z.literal("cancel"), reason: z.string().trim().min(1, "Give a cancellation reason.").max(500) }),
  z.object({ action: z.literal("reschedule"), scheduledAt: isoWhen, reason: z.string().trim().max(500).optional() }),
]);
export type MemberServiceAction = z.infer<typeof memberServiceAction>;

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const availabilityInput = z.object({
  days: z.array(z.object({
    dayOfWeek: z.number().int().min(1).max(7),
    startTime: hhmm,
    endTime: hhmm,
    slotMinutes: z.number().int().min(10).max(240),
  })).max(7),
}).strict();

let schemaPromise: Promise<void> | null = null;
export function ensureMemberServicesSchema(): Promise<void> {
  schemaPromise ??= (async () => {
    await ensureGtOnboardingSchema();
    await pool.query(`CREATE TABLE IF NOT EXISTS member_service_assignments (
      id serial PRIMARY KEY,
      source text NOT NULL,
      source_id integer NOT NULL,
      gym_id integer NOT NULL,
      mobile text NOT NULL,
      member_name text NOT NULL DEFAULT '',
      service text NOT NULL,
      staff_id integer,
      class_name text NOT NULL DEFAULT '',
      scheduled_at timestamptz NOT NULL,
      notes text NOT NULL DEFAULT '',
      status text NOT NULL DEFAULT 'pending',
      lead_id integer,
      created_by text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      cancelled_by text,
      cancelled_at timestamptz
    )`);
    await pool.query(`ALTER TABLE member_service_assignments
      ADD COLUMN IF NOT EXISTS user_id integer,
      ADD COLUMN IF NOT EXISTS cancel_reason text NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS confirmed_at timestamptz,
      ADD COLUMN IF NOT EXISTS completed_at timestamptz,
      ADD COLUMN IF NOT EXISTS reminder_sent_at timestamptz,
      ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN IF NOT EXISTS history jsonb NOT NULL DEFAULT '[]'`);
    await pool.query(`ALTER TABLE member_service_assignments ALTER COLUMN status SET DEFAULT 'pending'`);
    await pool.query(`UPDATE member_service_assignments SET status='pending' WHERE status='scheduled'`);
    await pool.query(`CREATE INDEX IF NOT EXISTS member_service_assignments_member_idx
      ON member_service_assignments(source, source_id)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS member_service_assignments_staff_idx
      ON member_service_assignments(staff_id, scheduled_at)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS staff_service_availability (
      staff_id integer NOT NULL,
      day_of_week integer NOT NULL,
      start_time text NOT NULL,
      end_time text NOT NULL,
      slot_minutes integer NOT NULL DEFAULT 30,
      updated_by text NOT NULL DEFAULT '',
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (staff_id, day_of_week)
    )`);
  })().catch((error) => { schemaPromise = null; throw error; });
  return schemaPromise;
}

const IST_OFFSET_MS = 330 * 60000;
function istParts(date: Date) {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const iso = ist.toISOString();
  const dow = ist.getUTCDay() === 0 ? 7 : ist.getUTCDay();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16), dayOfWeek: dow };
}
const fmtIst = (date: Date) => date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

type Queryable = Pick<PoolClient, "query">;

function checkWindow(when: Date) {
  if (when.getTime() < Date.now() - 10 * 60000) throw new GtOnboardingError(400, "Choose a date and time in the future.");
  if (when.getTime() > Date.now() + 180 * 86400000) throw new GtOnboardingError(400, "Choose a date within the next 6 months.");
}

/** Enforces the staff member's weekly hours (when set) and prevents overlapping open appointments. */
async function checkStaffSlot(q: Queryable, staffId: number, when: Date, excludeId: number | null) {
  const ist = istParts(when);
  const avail = (await q.query(`SELECT day_of_week, start_time, end_time, slot_minutes FROM staff_service_availability WHERE staff_id=$1`, [staffId])).rows;
  let slotMinutes = 30;
  if (avail.length > 0) {
    const day = avail.find((row) => row.day_of_week === ist.dayOfWeek);
    if (!day) throw new GtOnboardingError(409, "This staff member is not available on that day. Choose another day.");
    const start = toMinutes(day.start_time);
    const end = toMinutes(day.end_time);
    const at = toMinutes(ist.time);
    slotMinutes = day.slot_minutes;
    if (at < start || at + slotMinutes > end || (at - start) % slotMinutes !== 0) {
      throw new GtOnboardingError(409, `Choose one of this staff member's time slots (${day.start_time}–${day.end_time}, every ${slotMinutes} min).`);
    }
  }
  const clash = await q.query(`SELECT 1 FROM member_service_assignments
    WHERE staff_id=$1 AND status = ANY($2::text[]) AND ($3::integer IS NULL OR id<>$3)
      AND abs(extract(epoch FROM (scheduled_at - $4::timestamptz))) < $5 * 60
    LIMIT 1`, [staffId, OPEN_STATUSES, excludeId, when.toISOString(), slotMinutes]);
  if (clash.rowCount) throw new GtOnboardingError(409, "That time slot is already booked for this staff member.");
}

async function checkGxSlot(gymId: number, when: Date, className: string | undefined) {
  const ist = istParts(when);
  const schedule = await resolveGymSchedule(gymId);
  const slot = schedule.find((entry) => entry.dayOfWeek === ist.dayOfWeek && entry.startTime === ist.time
    && entry.className === className);
  if (!slot) throw new GtOnboardingError(400, "Choose a GX class from this branch's timetable on its scheduled day.");
  return slot.className;
}

async function notify(q: Queryable, recipient: { type: "staff" | "user"; id: number | null }, title: string, body: string, key: string) {
  if (!recipient.id) return;
  const link = recipient.type === "staff" ? "/staff" : "/fitness-journey";
  await q.query(`INSERT INTO notifications(recipient_type,recipient_id,title,body,link,batch_id)
    VALUES($1,$2,$3,$4,$5,$6)`, [recipient.type, recipient.id, title, body, link, key]);
}

function serializeRow(row: Record<string, unknown>) {
  const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);
  return {
    ...row,
    scheduledAt: iso(row.scheduledAt)!,
    createdAt: iso(row.createdAt)!,
    confirmedAt: iso(row.confirmedAt),
    completedAt: iso(row.completedAt),
    cancelledAt: iso(row.cancelledAt),
    reminderSentAt: iso(row.reminderSentAt),
  };
}
const SELECT_ASSIGNMENTS = `SELECT a.id, a.source, a.source_id AS "sourceId", a.gym_id AS "gymId", a.service,
    a.member_name AS "memberName", a.mobile,
    a.staff_id AS "staffId", s.name AS "staffName", a.class_name AS "className",
    a.scheduled_at AS "scheduledAt", a.notes, a.status, a.cancel_reason AS "cancelReason",
    a.created_at AS "createdAt", a.confirmed_at AS "confirmedAt", a.completed_at AS "completedAt",
    a.cancelled_at AS "cancelledAt", a.reminder_sent_at AS "reminderSentAt", a.history
  FROM member_service_assignments a LEFT JOIN staff s ON s.id = a.staff_id`;

export async function memberServicesOverview(gyms: number[]) {
  await ensureMemberServicesSchema();
  const [assignments, staff, availability, gymRows] = await Promise.all([
    pool.query(`${SELECT_ASSIGNMENTS} WHERE a.gym_id = ANY($1::integer[]) ORDER BY a.scheduled_at DESC LIMIT 3000`, [gyms]),
    pool.query(`SELECT id, name, gym_id AS "gymId", staff_category AS category FROM staff
      WHERE gym_id = ANY($1::integer[]) AND is_active AND archived_at IS NULL
        AND staff_category = ANY($2::text[]) ORDER BY name`, [gyms, ALL_SERVICE_CATEGORIES]),
    pool.query(`SELECT v.staff_id AS "staffId", v.day_of_week AS "dayOfWeek", v.start_time AS "startTime",
        v.end_time AS "endTime", v.slot_minutes AS "slotMinutes"
      FROM staff_service_availability v JOIN staff s ON s.id = v.staff_id
      WHERE s.gym_id = ANY($1::integer[]) ORDER BY v.staff_id, v.day_of_week`, [gyms]),
    pool.query(`SELECT id FROM gyms WHERE id = ANY($1::integer[])`, [gyms]),
  ]);
  const gx = await Promise.all(gymRows.rows.map(async (row: { id: number }) => ({
    gymId: row.id,
    classes: (await resolveGymSchedule(row.id)).map(({ dayOfWeek, startTime, endTime, className }) => ({ dayOfWeek, startTime, endTime, className })),
  })));
  return {
    assignments: assignments.rows.map(serializeRow),
    staff: staff.rows,
    availability: availability.rows,
    gx,
  };
}

export async function saveMemberService(gyms: number[], actor: string, input: MemberServiceInput) {
  await ensureMemberServicesSchema();
  const member = (await pool.query(newJoinersSql, [gyms])).rows
    .find((row) => row.source === input.source && row.sourceId === input.sourceId);
  if (!member) throw new GtOnboardingError(404, "New member not found in your branch.");
  if (input.completedAt) return recordCompletedService(member, actor, input);
  const when = new Date(input.scheduledAt);
  checkWindow(when);

  let staffRow: { id: number; name: string } | undefined;
  let className = "";
  const ist = istParts(when);
  if (input.service === "gx") {
    className = await checkGxSlot(member.gymId, when, input.className);
  } else if (!input.staffId && STAFF_OPTIONAL_SERVICES.includes(input.service)) {
    // Booked for the branch without a named trainer.
  } else {
    if (!input.staffId) throw new GtOnboardingError(400, `Choose a ${SERVICE_LABELS[input.service]}.`);
    staffRow = (await pool.query(`SELECT id, name FROM staff WHERE id=$1 AND gym_id=$2 AND is_active
      AND archived_at IS NULL AND staff_category = ANY($3::text[])`,
    [input.staffId, member.gymId, SERVICE_STAFF_CATEGORIES[input.service]])).rows[0];
    if (!staffRow) throw new GtOnboardingError(400, `Choose an active ${SERVICE_LABELS[input.service]} from this member's branch.`);
    await checkStaffSlot(pool, staffRow.id, when, null);
    // GT/PT appointment also becomes the onboarding trainer before onboarding starts.
    if ((input.service === "gt" || input.service === "pt") && !member.startedAt && member.trainerId !== staffRow.id) {
      await changeGtAssignment(gyms, actor, {
        source: input.source, sourceId: input.sourceId, version: input.version, trainerId: staffRow.id,
      });
    }
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (staffRow) {
      // Serialize bookings per staff member so two desks can't grab the same slot.
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`member-service-staff:${staffRow.id}`]);
      await checkStaffSlot(client, staffRow.id, when, null);
    }
    let leadId: number | null = null;
    if (input.service === "gx") {
      const dup = await client.query(`SELECT 1 FROM member_service_assignments WHERE source=$1 AND source_id=$2
        AND service='gx' AND status = ANY($4::text[]) AND scheduled_at=$3`, [input.source, input.sourceId, when.toISOString(), OPEN_STATUSES]);
      if (dup.rowCount) throw new GtOnboardingError(409, "This member is already booked into that class.");
      leadId = (await client.query(`INSERT INTO leads(kind,name,phone,gym_id,gym_name,class_name,preferred_date,preferred_time,message,source,status)
        VALUES('class',$1,$2,$3,$4,$5,$6,$7,$8,'new-joiner-assignment','new') RETURNING id`,
      [member.memberName, member.mobile, member.gymId, member.gymName, className, ist.date, ist.time,
        input.notes ? `Booked by branch: ${input.notes}` : "Booked by branch for a new member"])).rows[0].id;
    }
    const inserted = (await client.query(`INSERT INTO member_service_assignments
      (source,source_id,gym_id,mobile,member_name,service,staff_id,class_name,scheduled_at,notes,lead_id,created_by,user_id,status,history)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'pending',
        jsonb_build_array(jsonb_build_object('action','created','actor',$12::text,'at',now(),'scheduledAt',$9::timestamptz)))
      RETURNING id`,
    [input.source, input.sourceId, member.gymId, member.mobile, member.memberName, input.service,
      staffRow?.id ?? null, className, when.toISOString(), input.notes ?? "", leadId, actor, member.userId ?? null])).rows[0];
    const label = input.service === "gx" ? className : SERVICE_LABELS[input.service];
    if (staffRow) {
      await notify(client, { type: "staff", id: staffRow.id }, `New ${SERVICE_LABELS[input.service]} appointment`,
        `${member.memberName} (${member.gymName}) is booked with you on ${fmtIst(when)} IST. Please confirm it in your dashboard.${input.notes ? ` Note: ${input.notes}` : ""}`,
        `member-service:${inserted.id}:staff:created`);
    }
    await notify(client, { type: "user", id: member.userId ?? null }, `${label} booked`,
      staffRow
        ? `Your ${SERVICE_LABELS[input.service]} appointment with ${staffRow.name} is on ${fmtIst(when)} IST at ${member.gymName}.`
        : input.service === "gx"
          ? `You're booked into ${className} on ${fmtIst(when)} IST at ${member.gymName}.`
          : `Your ${SERVICE_LABELS[input.service]} is booked for ${fmtIst(when)} IST at ${member.gymName}.`,
      `member-service:${inserted.id}:member:created`);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Completed date/time for BCA report / physical assessment: in the past, within the last 6 months. */
function checkCompletedAt(service: string, value: string): Date {
  if (!STAFF_OPTIONAL_SERVICES.includes(service as MemberService)) {
    throw new GtOnboardingError(400, "Only BCA report and physical assessment can be recorded with a completed time.");
  }
  const at = new Date(value);
  if (at.getTime() > Date.now() + 15 * 60000) throw new GtOnboardingError(400, "The completed date and time cannot be in the future.");
  if (at.getTime() < Date.now() - 180 * 86400000) throw new GtOnboardingError(400, "Choose a completed date within the last 6 months.");
  return at;
}

async function recordCompletedService(
  member: { gymId: number; mobile: string; memberName: string; userId?: number | null },
  actor: string,
  input: MemberServiceInput,
) {
  const at = checkCompletedAt(input.service, input.completedAt!);
  let staffId: number | null = null;
  if (input.staffId) {
    const staffRow = (await pool.query(`SELECT id FROM staff WHERE id=$1 AND gym_id=$2 AND is_active
      AND archived_at IS NULL AND staff_category = ANY($3::text[])`,
    [input.staffId, member.gymId, SERVICE_STAFF_CATEGORIES[input.service as Exclude<MemberService, "gx">]])).rows[0];
    if (!staffRow) throw new GtOnboardingError(400, `Choose an active trainer from this member's branch.`);
    staffId = staffRow.id;
  }
  const history = [
    { action: "created", actor, at: new Date().toISOString(), scheduledAt: at.toISOString() },
    { action: "complete", actor, at: new Date().toISOString(), ...(input.notes ? { note: input.notes } : {}) },
  ];
  await pool.query(`INSERT INTO member_service_assignments
    (source,source_id,gym_id,mobile,member_name,service,staff_id,class_name,scheduled_at,notes,created_by,user_id,status,completed_at,history)
    VALUES($1,$2,$3,$4,$5,$6,$7,'',$8,$9,$10,$11,'completed',$8,$12::jsonb)`,
  [input.source, input.sourceId, member.gymId, member.mobile, member.memberName, input.service, staffId,
    at.toISOString(), input.notes ?? "", actor, member.userId ?? null, JSON.stringify(history)]);
}

/**
 * Status changes and reschedules. `ownStaffId` restricts the action to the
 * assigned staff member's own appointments (confirm / complete only).
 */
export async function actOnMemberService(
  scope: { gyms: number[] | null; ownStaffId?: number },
  actor: string,
  id: number,
  input: MemberServiceAction,
) {
  await ensureMemberServicesSchema();
  if (scope.ownStaffId && (input.action === "cancel" || input.action === "reschedule")) {
    throw new GtOnboardingError(403, "Ask your branch desk to reschedule or cancel this appointment.");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const row = (await client.query(`SELECT a.*, g.name AS gym_name, s.name AS staff_name
      FROM member_service_assignments a JOIN gyms g ON g.id=a.gym_id LEFT JOIN staff s ON s.id=a.staff_id
      WHERE a.id=$1 AND ($2::integer[] IS NULL OR a.gym_id = ANY($2::integer[]))
        AND ($3::integer IS NULL OR a.staff_id=$3)
      FOR UPDATE OF a`, [id, scope.gyms, scope.ownStaffId ?? null])).rows[0];
    if (!row) throw new GtOnboardingError(404, "Appointment not found.");
    if (!OPEN_STATUSES.includes(row.status)) throw new GtOnboardingError(409, `This appointment is already ${row.status}.`);
    const label = row.service === "gx" ? row.class_name : SERVICE_LABELS[row.service as MemberService];
    const at = new Date(row.scheduled_at);
    const historyEntry: Record<string, unknown> = { action: input.action, actor, at: new Date().toISOString() };
    const keyBase = `member-service:${id}:${Date.now()}`;

    if (input.action === "confirm") {
      if (row.status === "confirmed") throw new GtOnboardingError(409, "This appointment is already confirmed.");
      await client.query(`UPDATE member_service_assignments SET status='confirmed', confirmed_at=now(), updated_at=now(),
        history=history||jsonb_build_array($2::jsonb) WHERE id=$1`, [id, JSON.stringify(historyEntry)]);
      await notify(client, { type: "user", id: row.user_id }, `${label} confirmed`,
        `Your ${label} appointment${row.staff_name ? ` with ${row.staff_name}` : ""} on ${fmtIst(at)} IST at ${row.gym_name} is confirmed.`,
        `${keyBase}:member:confirmed`);
    } else if (input.action === "complete") {
      // BCA / assessment can be recorded with the actual completed time (even if taken early).
      const completedAt = input.completedAt ? checkCompletedAt(row.service, input.completedAt) : new Date();
      if (!input.completedAt && at.getTime() > Date.now() + 15 * 60000) throw new GtOnboardingError(409, "Mark it completed after the appointment time.");
      if (input.note) historyEntry.note = input.note;
      if (input.completedAt) historyEntry.completedAt = completedAt.toISOString();
      await client.query(`UPDATE member_service_assignments SET status='completed', completed_at=$3, updated_at=now(),
        history=history||jsonb_build_array($2::jsonb) WHERE id=$1`, [id, JSON.stringify(historyEntry), completedAt.toISOString()]);
      if (row.lead_id) await client.query(`UPDATE leads SET status='converted', updated_at=now() WHERE id=$1 AND source='new-joiner-assignment'`, [row.lead_id]);
    } else if (input.action === "cancel") {
      historyEntry.reason = input.reason;
      await client.query(`UPDATE member_service_assignments SET status='cancelled', cancelled_at=now(), cancelled_by=$3,
        cancel_reason=$4, updated_at=now(), history=history||jsonb_build_array($2::jsonb) WHERE id=$1`,
      [id, JSON.stringify(historyEntry), actor, input.reason]);
      if (row.lead_id) await client.query(`UPDATE leads SET status='lost', updated_at=now() WHERE id=$1 AND source='new-joiner-assignment'`, [row.lead_id]);
      await notify(client, { type: "staff", id: row.staff_id }, `${label} appointment cancelled`,
        `${row.member_name}'s appointment on ${fmtIst(at)} IST was cancelled. Reason: ${input.reason}`, `${keyBase}:staff:cancelled`);
      await notify(client, { type: "user", id: row.user_id }, `${label} cancelled`,
        `Your ${label} appointment on ${fmtIst(at)} IST at ${row.gym_name} was cancelled. Reason: ${input.reason}`, `${keyBase}:member:cancelled`);
    } else {
      const when = new Date(input.scheduledAt);
      checkWindow(when);
      if (when.getTime() === at.getTime()) throw new GtOnboardingError(400, "Choose a different date or time.");
      if (row.staff_id) {
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`member-service-staff:${row.staff_id}`]);
        await checkStaffSlot(client, row.staff_id, when, id);
      } else {
        await checkGxSlot(row.gym_id, when, row.class_name);
      }
      Object.assign(historyEntry, { from: at.toISOString(), to: when.toISOString(), ...(input.reason ? { reason: input.reason } : {}) });
      // A rescheduled appointment returns to pending until it is confirmed again, and gets a fresh reminder.
      await client.query(`UPDATE member_service_assignments SET scheduled_at=$3, status='pending', confirmed_at=NULL,
        reminder_sent_at=NULL, updated_at=now(), history=history||jsonb_build_array($2::jsonb) WHERE id=$1`,
      [id, JSON.stringify(historyEntry), when.toISOString()]);
      if (row.lead_id) {
        const ist = istParts(when);
        await client.query(`UPDATE leads SET preferred_date=$2, preferred_time=$3, updated_at=now() WHERE id=$1 AND source='new-joiner-assignment'`, [row.lead_id, ist.date, ist.time]);
      }
      await notify(client, { type: "staff", id: row.staff_id }, `${label} appointment rescheduled`,
        `${row.member_name}'s appointment moved from ${fmtIst(at)} to ${fmtIst(when)} IST. Please confirm the new time.`, `${keyBase}:staff:rescheduled`);
      await notify(client, { type: "user", id: row.user_id }, `${label} rescheduled`,
        `Your ${label} appointment at ${row.gym_name} moved to ${fmtIst(when)} IST.`, `${keyBase}:member:rescheduled`);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function saveStaffAvailability(gyms: number[], actor: string, staffId: number, days: z.infer<typeof availabilityInput>["days"]) {
  await ensureMemberServicesSchema();
  const staff = (await pool.query(`SELECT id FROM staff WHERE id=$1 AND gym_id = ANY($2::integer[]) AND is_active
    AND archived_at IS NULL AND staff_category = ANY($3::text[])`, [staffId, gyms, ALL_SERVICE_CATEGORIES])).rows[0];
  if (!staff) throw new GtOnboardingError(404, "Staff member not found in your branch.");
  const seen = new Set<number>();
  for (const day of days) {
    if (seen.has(day.dayOfWeek)) throw new GtOnboardingError(400, "Each day can only be listed once.");
    seen.add(day.dayOfWeek);
    if (toMinutes(day.endTime) - toMinutes(day.startTime) < day.slotMinutes) {
      throw new GtOnboardingError(400, "Each working day must end after its start and fit at least one slot.");
    }
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM staff_service_availability WHERE staff_id=$1", [staffId]);
    for (const day of days) {
      await client.query(`INSERT INTO staff_service_availability(staff_id,day_of_week,start_time,end_time,slot_minutes,updated_by)
        VALUES($1,$2,$3,$4,$5,$6)`, [staffId, day.dayOfWeek, day.startTime, day.endTime, day.slotMinutes, actor]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** The signed-in staff member's own appointments (any branch they're assigned to). */
export async function staffOwnAppointments(staffId: number) {
  await ensureMemberServicesSchema();
  const rows = await pool.query(`${SELECT_ASSIGNMENTS}
    WHERE a.staff_id=$1 AND (a.status = ANY($2::text[]) OR a.scheduled_at > now() - interval '30 days')
    ORDER BY a.scheduled_at ASC LIMIT 500`, [staffId, OPEN_STATUSES]);
  return rows.rows.map(serializeRow);
}

// ── Member reminders (lazy, from the member notification poll) ──
const lastReminderCheck = new Map<number, number>();
/** Sends one reminder per open appointment within the next 24 hours. Never throws. */
export async function ensureMemberServiceReminders(userId: number): Promise<void> {
  const now = Date.now();
  if ((lastReminderCheck.get(userId) ?? 0) > now - 5 * 60000) return;
  lastReminderCheck.set(userId, now);
  try {
    await ensureMemberServicesSchema();
    // Link unclaimed rows only when the app account is the unique owner of that mobile
    // and is already linked to the appointment's branch (same rule as GT onboarding).
    await pool.query(`UPDATE member_service_assignments a SET user_id=$1
      FROM users u
      WHERE u.id=$1 AND a.user_id IS NULL
        AND a.mobile = right(regexp_replace(u.mobile,'[^0-9]','','g'),10)
        AND EXISTS(SELECT 1 FROM member_journey_branch_links l WHERE l.user_id=u.id AND l.gym_id=a.gym_id)
        AND (SELECT count(*) FROM users u2 WHERE right(regexp_replace(u2.mobile,'[^0-9]','','g'),10)=a.mobile)=1`, [userId]);
    const due = await pool.query(`UPDATE member_service_assignments a SET reminder_sent_at=now()
      FROM gyms g, (SELECT id FROM member_service_assignments WHERE user_id=$1 AND status = ANY($2::text[])
          AND reminder_sent_at IS NULL AND scheduled_at > now() AND scheduled_at <= now() + interval '24 hours') d
      WHERE a.id=d.id AND g.id=a.gym_id AND a.reminder_sent_at IS NULL
      RETURNING a.id, a.service, a.class_name, a.scheduled_at, a.staff_id, g.name AS gym_name,
        (SELECT name FROM staff WHERE id=a.staff_id) AS staff_name`, [userId, OPEN_STATUSES]);
    for (const row of due.rows) {
      const label = row.service === "gx" ? row.class_name : SERVICE_LABELS[row.service as MemberService];
      await notify(pool, { type: "user", id: userId }, `Reminder: ${label} appointment`,
        `Your ${label} appointment${row.staff_name ? ` with ${row.staff_name}` : ""} is on ${fmtIst(new Date(row.scheduled_at))} IST at ${row.gym_name}.`,
        `member-service:${row.id}:reminder:${new Date(row.scheduled_at).toISOString()}`);
    }
  } catch (error) {
    logger.warn({ err: error, userId }, "member service reminder failed");
  }
}
