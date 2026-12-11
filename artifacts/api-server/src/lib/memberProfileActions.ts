import { z } from "zod";
import { pool } from "@workspace/db";
import { ensureMemberBillsTable } from "./memberBills";

const mobileSchema = z.string().trim().transform((value) => value.replace(/\D/g, "").slice(-10)).refine((value) => value.length === 10, "Enter a valid 10-digit mobile number.");
const calendarDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  return date.toISOString().slice(0, 10) === value;
}, "Choose a valid calendar date.");

export const memberProfileCallSchema = z.object({
  gymId: z.number().int().positive(),
  mobile: mobileSchema,
  memberName: z.string().trim().min(2).max(120),
  outcome: z.enum(["connected", "no_answer", "callback", "voicemail", "other"]),
  note: z.string().trim().max(2000).default(""),
});

export const memberProfileAppointmentSchema = z.object({
  gymId: z.number().int().positive(),
  mobile: mobileSchema,
  memberName: z.string().trim().min(2).max(120),
  appointmentType: z.string().trim().min(2).max(100),
  scheduledDate: calendarDateSchema,
  scheduledTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  note: z.string().trim().max(1000).default(""),
});

export const memberProfileAdvancePaymentSchema = z.object({
  gymId: z.number().int().positive(),
  mobile: mobileSchema,
  memberName: z.string().trim().min(2).max(120),
  amountInr: z.number().positive().max(10_000_000).refine((value) => Number.isInteger(value * 100), "Amount can have at most two decimal places."),
  paymentMode: z.enum(["Cash", "Credit Card", "Debit Card", "UPI", "Bank Transfer", "Cheque", "Online", "Wallet"]),
  reference: z.string().trim().max(160).default(""),
  note: z.string().trim().max(1000).default(""),
});

export type MemberProfileCallInput = z.infer<typeof memberProfileCallSchema>;
export type MemberProfileAppointmentInput = z.infer<typeof memberProfileAppointmentSchema>;
export type MemberProfileAdvancePaymentInput = z.infer<typeof memberProfileAdvancePaymentSchema>;
export type MemberProfileActionActor = { partnerId: number } | { staffId: number };

let ensurePromise: Promise<void> | null = null;

export async function ensureMemberProfileActionsTables(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = pool.query(`
      CREATE TABLE IF NOT EXISTS member_profile_call_logs (
        id serial PRIMARY KEY,
        gym_id integer NOT NULL,
        mobile text NOT NULL,
        member_name text NOT NULL,
        outcome text NOT NULL,
        note text NOT NULL DEFAULT '',
        created_by_partner_id integer,
        created_by_staff_id integer,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE member_profile_call_logs
        ALTER COLUMN created_by_partner_id DROP NOT NULL;
      ALTER TABLE member_profile_call_logs
        ADD COLUMN IF NOT EXISTS created_by_staff_id integer;
      CREATE INDEX IF NOT EXISTS member_profile_call_logs_member_idx
        ON member_profile_call_logs (gym_id, mobile, created_at DESC);

      CREATE TABLE IF NOT EXISTS member_profile_appointments (
        id serial PRIMARY KEY,
        gym_id integer NOT NULL,
        mobile text NOT NULL,
        member_name text NOT NULL,
        appointment_type text NOT NULL,
        scheduled_at timestamptz NOT NULL,
        note text NOT NULL DEFAULT '',
        status text NOT NULL DEFAULT 'scheduled',
        created_by_partner_id integer,
        created_by_staff_id integer,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE member_profile_appointments
        ALTER COLUMN created_by_partner_id DROP NOT NULL;
      ALTER TABLE member_profile_appointments
        ADD COLUMN IF NOT EXISTS created_by_staff_id integer;
      CREATE INDEX IF NOT EXISTS member_profile_appointments_member_idx
        ON member_profile_appointments (gym_id, mobile, scheduled_at DESC);

      CREATE TABLE IF NOT EXISTS member_profile_advance_payments (
        id serial PRIMARY KEY,
        gym_id integer NOT NULL,
        mobile text NOT NULL,
        member_name text NOT NULL,
        amount_inr numeric(12,2) NOT NULL CHECK (amount_inr > 0),
        payment_mode text NOT NULL,
        reference text NOT NULL DEFAULT '',
        note text NOT NULL DEFAULT '',
        created_by_partner_id integer,
        created_by_staff_id integer,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE member_profile_advance_payments
        ALTER COLUMN created_by_partner_id DROP NOT NULL;
      ALTER TABLE member_profile_advance_payments
        ADD COLUMN IF NOT EXISTS created_by_staff_id integer;
      CREATE INDEX IF NOT EXISTS member_profile_advance_payments_member_idx
        ON member_profile_advance_payments (gym_id, mobile, created_at DESC)
    `).then(() => undefined).catch((error: unknown) => {
      ensurePromise = null;
      throw error;
    });
  }
  await ensurePromise;
}

type TimestampValue = Date | string;
const asIso = (value: TimestampValue) => value instanceof Date ? value.toISOString() : new Date(value).toISOString();

export async function listMemberProfileActions(
  gymId: number,
  mobile: string,
  includeFinancialRecords = true,
) {
  await ensureMemberProfileActionsTables();
  if (includeFinancialRecords) await ensureMemberBillsTable();
  const [calls, appointments] = await Promise.all([
    pool.query<{
      id: number; member_name: string; outcome: string; note: string; created_at: TimestampValue;
    }>(
      `SELECT id, member_name, outcome, note, created_at
       FROM member_profile_call_logs
       WHERE gym_id = $1 AND mobile = $2
       ORDER BY created_at DESC, id DESC LIMIT 100`,
      [gymId, mobile],
    ),
    pool.query<{
      id: number; member_name: string; appointment_type: string; scheduled_at: TimestampValue;
      note: string; status: string; created_at: TimestampValue;
    }>(
      `SELECT id, member_name, appointment_type, scheduled_at, note, status, created_at
       FROM member_profile_appointments
       WHERE gym_id = $1 AND mobile = $2
       ORDER BY scheduled_at DESC, id DESC LIMIT 100`,
      [gymId, mobile],
    ),
  ]);
  const financialRecords = includeFinancialRecords ? await Promise.all([
    pool.query<{
      id: number; member_name: string; amount_inr: number | string; payment_mode: string;
      reference: string; note: string; created_at: TimestampValue;
    }>(
      `SELECT id, member_name, amount_inr::float8 AS amount_inr, payment_mode, reference, note, created_at
       FROM member_profile_advance_payments
       WHERE gym_id = $1 AND mobile = $2
       ORDER BY created_at DESC, id DESC LIMIT 100`,
      [gymId, mobile],
    ),
    pool.query<{
      id: number; bill_type: string; invoice_date: string; total_inr: number | string;
      paid_inr: number | string; pending_inr: number | string; created_at: TimestampValue;
    }>(
      `SELECT id, bill_type, invoice_date, total_inr::float8 AS total_inr,
              paid_inr::float8 AS paid_inr, pending_inr::float8 AS pending_inr, created_at
       FROM member_bills
       WHERE gym_id = $1 AND mobile = $2
       ORDER BY invoice_date DESC, id DESC LIMIT 100`,
      [gymId, mobile],
    ),
  ]) : null;
  const advances = financialRecords?.[0];
  const invoices = financialRecords?.[1];
  return {
    calls: calls.rows.map((row) => ({
      id: Number(row.id), memberName: row.member_name, outcome: row.outcome, note: row.note,
      createdAt: asIso(row.created_at),
    })),
    appointments: appointments.rows.map((row) => ({
      id: Number(row.id), memberName: row.member_name, appointmentType: row.appointment_type,
      scheduledAt: asIso(row.scheduled_at), note: row.note, status: row.status,
      createdAt: asIso(row.created_at),
    })),
    advancePayments: advances?.rows.map((row) => ({
      id: Number(row.id), memberName: row.member_name, amountInr: Number(row.amount_inr),
      paymentMode: row.payment_mode, reference: row.reference, note: row.note,
      createdAt: asIso(row.created_at),
    })) ?? [],
    invoices: invoices?.rows.map((row) => ({
      id: Number(row.id), billType: row.bill_type, invoiceDate: row.invoice_date,
      totalInr: Number(row.total_inr), paidInr: Number(row.paid_inr),
      pendingInr: Number(row.pending_inr),
      status: Number(row.pending_inr) <= 0 ? "paid" : Number(row.paid_inr) > 0 ? "partial" : "unpaid",
      createdAt: asIso(row.created_at),
    })) ?? [],
  };
}

function actorColumns(actor: MemberProfileActionActor): [number | null, number | null] {
  return "partnerId" in actor ? [actor.partnerId, null] : [null, actor.staffId];
}

export async function createMemberProfileCall(input: MemberProfileCallInput, actor: MemberProfileActionActor) {
  await ensureMemberProfileActionsTables();
  const [partnerId, staffId] = actorColumns(actor);
  const result = await pool.query<{
    id: number; member_name: string; outcome: string; note: string; created_at: TimestampValue;
  }>(
    `INSERT INTO member_profile_call_logs
       (gym_id, mobile, member_name, outcome, note, created_by_partner_id, created_by_staff_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, member_name, outcome, note, created_at`,
    [input.gymId, input.mobile, input.memberName, input.outcome, input.note, partnerId, staffId],
  );
  const row = result.rows[0]!;
  return { id: Number(row.id), memberName: row.member_name, outcome: row.outcome, note: row.note, createdAt: asIso(row.created_at) };
}

export async function createMemberProfileAppointment(input: MemberProfileAppointmentInput, actor: MemberProfileActionActor) {
  await ensureMemberProfileActionsTables();
  const [partnerId, staffId] = actorColumns(actor);
  const result = await pool.query<{
    id: number; member_name: string; appointment_type: string; scheduled_at: TimestampValue;
    note: string; status: string; created_at: TimestampValue;
  }>(
    `INSERT INTO member_profile_appointments
       (gym_id, mobile, member_name, appointment_type, scheduled_at, note, created_by_partner_id, created_by_staff_id)
     SELECT $1, $2, $3, $4, (($5::date + $6::time) AT TIME ZONE 'Asia/Kolkata'), $7, $8, $9
     WHERE (($5::date + $6::time) AT TIME ZONE 'Asia/Kolkata') > now()
     RETURNING id, member_name, appointment_type, scheduled_at, note, status, created_at`,
    [input.gymId, input.mobile, input.memberName, input.appointmentType, input.scheduledDate, input.scheduledTime, input.note, partnerId, staffId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: Number(row.id), memberName: row.member_name, appointmentType: row.appointment_type,
    scheduledAt: asIso(row.scheduled_at), note: row.note, status: row.status,
    createdAt: asIso(row.created_at),
  };
}

export async function createMemberProfileAdvancePayment(input: MemberProfileAdvancePaymentInput, actor: MemberProfileActionActor) {
  await ensureMemberProfileActionsTables();
  const [partnerId, staffId] = actorColumns(actor);
  const result = await pool.query<{
    id: number; member_name: string; amount_inr: number | string; payment_mode: string;
    reference: string; note: string; created_at: TimestampValue;
  }>(
    `INSERT INTO member_profile_advance_payments
       (gym_id, mobile, member_name, amount_inr, payment_mode, reference, note, created_by_partner_id, created_by_staff_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id, member_name, amount_inr::float8 AS amount_inr, payment_mode, reference, note, created_at`,
    [input.gymId, input.mobile, input.memberName, input.amountInr, input.paymentMode, input.reference, input.note, partnerId, staffId],
  );
  const row = result.rows[0]!;
  return {
    id: Number(row.id), memberName: row.member_name, amountInr: Number(row.amount_inr),
    paymentMode: row.payment_mode, reference: row.reference, note: row.note,
    createdAt: asIso(row.created_at),
  };
}
