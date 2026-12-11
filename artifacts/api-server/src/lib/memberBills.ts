import { z } from "zod";
import { db, membershipsTable, pool } from "@workspace/db";
import { inArray } from "drizzle-orm";

/**
 * Front-desk member bills (pro forma invoices) recorded by Sales staff or
 * branch owners after "Add Member & Bill". Payment is collected at the desk
 * (cash, card, UPI, …) — no payment gateway is involved.
 */

export const PAYMENT_MODES = [
  "Cash",
  "Credit Card",
  "Debit Card",
  "UPI",
  "Bank Transfer",
  "Cheque",
  "Online",
  "Wallet",
] as const;

/** Service fees always include GST at this single rate (business rule). */
export const GST_RATE = 5;

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const memberBillItemSchema = z.object({
  packageId: z.number().int().refine((value) => value !== 0, "Choose a plan for every line."),
  description: z.string().trim().min(1).max(200),
  serviceName: z.string().max(160).default(""),
  duration: z.string().max(80).default(""),
  startDate: dateString,
  expiryDate: dateString.or(z.literal("")).default(""),
  sessions: z.number().int().nonnegative().nullable().default(null),
  quantity: z.number().int().min(1).max(100),
  feeInr: z.number().nonnegative().max(10_000_000),
  discountValue: z.number().nonnegative().max(10_000_000).default(0),
  discountType: z.enum(["percent", "flat"]).default("percent"),
  taxRate: z.number().optional().transform(() => GST_RATE),
});

export const memberBillInputSchema = z.object({
  billType: z.enum(["service", "package", "deal"]),
  invoiceDate: dateString,
  salesRep: z.string().max(120).default(""),
  memberName: z.string().trim().min(2).max(120),
  mobile: z.string().trim().max(20),
  taxInclusive: z.boolean().optional().transform(() => true),
  items: z.array(memberBillItemSchema).min(1).max(20),
  payments: z
    .array(z.object({ mode: z.enum(PAYMENT_MODES), amountInr: z.number().positive().max(10_000_000) }))
    .max(10)
    .default([]),
  discountReason: z.string().max(300).default(""),
  customerNotes: z.string().max(1000).default(""),
  internalNotes: z.string().max(1000).default(""),
  /** Admin-issued employee discount code; replaces per-line discounts. */
  employeeDiscountCode: z.string().trim().max(40).default(""),
});

export type MemberBillInput = z.infer<typeof memberBillInputSchema>;

const money = (value: number) => Math.round(value * 100) / 100;

export type EmployeeDiscount = { discountType: "percent" | "flat"; discountValue: number };

/**
 * Server-authoritative bill totals (the client mirrors this for display only).
 * An employee discount replaces per-line discounts: percent applies to every
 * line, flat is spread across lines in proportion to their gross amount.
 */
export function calculateMemberBill(
  input: Pick<MemberBillInput, "items" | "payments" | "taxInclusive">,
  employeeDiscount: EmployeeDiscount | null = null,
) {
  let subtotal = 0;
  let tax = 0;
  let discount = 0;
  const gross = input.items.reduce((sum, item) => sum + item.feeInr * item.quantity, 0);
  const lines = input.items.map((item) => {
    const base = item.feeInr * item.quantity;
    const lineDiscount = employeeDiscount
      ? Math.min(
          base,
          employeeDiscount.discountType === "percent"
            ? (base * Math.min(employeeDiscount.discountValue, 100)) / 100
            : gross > 0
              ? (Math.min(employeeDiscount.discountValue, gross) * base) / gross
              : 0,
        )
      : Math.min(
          base,
          item.discountType === "percent" ? (base * Math.min(item.discountValue, 100)) / 100 : item.discountValue,
        );
    const net = base - lineDiscount;
    const lineTax = input.taxInclusive
      ? net - net / (1 + item.taxRate / 100)
      : (net * item.taxRate) / 100;
    const lineSubtotal = input.taxInclusive ? net - lineTax : net;
    subtotal += lineSubtotal;
    tax += lineTax;
    discount += lineDiscount;
    return { ...item, discountInr: money(lineDiscount), taxInr: money(lineTax), totalInr: money(lineSubtotal + lineTax) };
  });
  const exactTotal = money(subtotal + tax);
  const totalInr = Math.round(exactTotal);
  const paidInr = money(input.payments.reduce((sum, payment) => sum + payment.amountInr, 0));
  return {
    lines,
    subtotalInr: money(subtotal),
    discountInr: money(discount),
    taxInr: money(tax),
    roundingInr: money(totalInr - exactTotal),
    totalInr,
    paidInr,
    pendingInr: money(Math.max(0, totalInr - paidInr)),
  };
}

/** CRM package IDs for local Admin > Memberships plans (see packageBookings). */
const LOCAL_PLAN_ID_OFFSET = 1_000_000;

/**
 * Enforce admin min/max prices for local plans: the per-unit amount after
 * discount may not drop below the minimum, and the fee may not exceed the maximum.
 */
export async function memberBillPriceLimitError(
  lines: { packageId: number; description: string; feeInr: number; quantity: number; discountInr: number }[],
): Promise<string | null> {
  const planIds = [...new Set(lines.filter((l) => l.packageId <= -LOCAL_PLAN_ID_OFFSET).map((l) => -l.packageId - LOCAL_PLAN_ID_OFFSET))];
  if (!planIds.length) return null;
  const plans = await db
    .select({ id: membershipsTable.id, name: membershipsTable.name, min: membershipsTable.minPriceInr, max: membershipsTable.maxPriceInr })
    .from(membershipsTable)
    .where(inArray(membershipsTable.id, planIds));
  const byId = new Map(plans.map((p) => [p.id, p]));
  for (const line of lines) {
    if (line.packageId > -LOCAL_PLAN_ID_OFFSET) continue;
    const plan = byId.get(-line.packageId - LOCAL_PLAN_ID_OFFSET);
    if (!plan) continue;
    const unitNet = (line.feeInr * line.quantity - line.discountInr) / line.quantity;
    if (plan.min != null && unitNet + 0.005 < plan.min) {
      return `Minimum amount is exhausted for ${plan.name}. The price cannot go below ₹${plan.min.toLocaleString("en-IN")}.`;
    }
    if (plan.max != null && line.feeInr > plan.max + 0.005) {
      return `Maximum price for ${plan.name} is ₹${plan.max.toLocaleString("en-IN")}.`;
    }
  }
  return null;
}

let ensurePromise: Promise<void> | null = null;

export async function ensureMemberBillsTable(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = pool
      .query(`
        CREATE TABLE IF NOT EXISTS member_bills (
          id serial PRIMARY KEY,
          gym_id integer NOT NULL,
          mobile text NOT NULL,
          member_name text NOT NULL,
          bill_type text NOT NULL,
          invoice_date text NOT NULL,
          sales_rep text NOT NULL DEFAULT '',
          tax_inclusive boolean NOT NULL DEFAULT false,
          items jsonb NOT NULL,
          payments jsonb NOT NULL,
          subtotal_inr numeric(12,2) NOT NULL,
          discount_inr numeric(12,2) NOT NULL,
          tax_inr numeric(12,2) NOT NULL,
          rounding_inr numeric(12,2) NOT NULL,
          total_inr numeric(12,2) NOT NULL,
          paid_inr numeric(12,2) NOT NULL,
          pending_inr numeric(12,2) NOT NULL,
          discount_reason text NOT NULL DEFAULT '',
          customer_notes text NOT NULL DEFAULT '',
          internal_notes text NOT NULL DEFAULT '',
          created_by_staff_id integer,
          created_by_partner_id integer,
          created_at timestamptz NOT NULL DEFAULT now()
        )
      `)
      .then(() => pool.query(`CREATE INDEX IF NOT EXISTS member_bills_gym_mobile_idx ON member_bills (gym_id, mobile)`))
      .then(() =>
        pool.query(`
          ALTER TABLE member_bills
            ADD COLUMN IF NOT EXISTS customer_notes_status text NOT NULL DEFAULT 'none',
            ADD COLUMN IF NOT EXISTS customer_notes_reviewed_at timestamptz,
            ADD COLUMN IF NOT EXISTS employee_discount_id integer,
            ADD COLUMN IF NOT EXISTS employee_discount_code text NOT NULL DEFAULT '',
            ADD COLUMN IF NOT EXISTS email_status text NOT NULL DEFAULT 'pending',
            ADD COLUMN IF NOT EXISTS email_error text,
            ADD COLUMN IF NOT EXISTS email_sent_at timestamptz,
            ADD COLUMN IF NOT EXISTS email_attempts integer NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS whatsapp_status text NOT NULL DEFAULT 'pending',
            ADD COLUMN IF NOT EXISTS whatsapp_error text,
            ADD COLUMN IF NOT EXISTS whatsapp_sent_at timestamptz,
            ADD COLUMN IF NOT EXISTS whatsapp_attempts integer NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS payment_revision integer NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS last_payment_amount_inr numeric(12,2) NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS invoice_revision integer NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS trainer_booking_id integer
        `),
      )
      .then(() => pool.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS member_bills_trainer_booking_unique
        ON member_bills (trainer_booking_id)
        WHERE trainer_booking_id IS NOT NULL
      `))
      .then(() => pool.query(`
        CREATE TABLE IF NOT EXISTS member_bill_payment_notices (
          bill_id integer NOT NULL,
          payment_revision integer NOT NULL,
          gym_id integer NOT NULL,
          snapshot jsonb NOT NULL,
          public_origin text NOT NULL DEFAULT '',
          email_status text NOT NULL DEFAULT 'pending',
          email_error text,
          email_sent_at timestamptz,
          email_attempts integer NOT NULL DEFAULT 0,
          whatsapp_status text NOT NULL DEFAULT 'pending',
          whatsapp_error text,
          whatsapp_sent_at timestamptz,
          whatsapp_attempts integer NOT NULL DEFAULT 0,
          updated_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (bill_id, payment_revision)
        )
      `))
      .then(() => pool.query(`
        CREATE TABLE IF NOT EXISTS member_bill_update_notices (
          bill_id integer NOT NULL,
          invoice_revision integer NOT NULL,
          gym_id integer NOT NULL,
          snapshot jsonb NOT NULL,
          public_origin text NOT NULL DEFAULT '',
          email_status text NOT NULL DEFAULT 'pending',
          email_error text,
          email_sent_at timestamptz,
          email_attempts integer NOT NULL DEFAULT 0,
          sms_status text NOT NULL DEFAULT 'pending',
          sms_error text,
          sms_sent_at timestamptz,
          sms_attempts integer NOT NULL DEFAULT 0,
          updated_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (bill_id, invoice_revision)
        )
      `))
      .then(() => undefined)
      .catch((error: unknown) => {
        ensurePromise = null;
        throw error;
      });
  }
  await ensurePromise;
}

export async function insertMemberBill(
  gymId: number,
  mobile: string,
  input: MemberBillInput,
  createdBy: { staffId?: number; partnerId?: number },
  publicOrigin = "",
) {
  let employee: Awaited<ReturnType<typeof findEmployeeDiscount>> = null;
  if (input.employeeDiscountCode) {
    employee = await findEmployeeDiscount(input.employeeDiscountCode);
    if (!employee) return { error: "This employee discount code is not valid." } as const;
  }
  const totals = calculateMemberBill(input, employee);
  const discountReason =
    input.discountReason.trim() || (employee ? `Employee discount: ${employee.employeeName} (${employee.code})` : "");
  if (totals.paidInr > totals.totalInr) {
    return { error: "Payments cannot be more than the total due." } as const;
  }
  const limitError = await memberBillPriceLimitError(totals.lines);
  if (limitError) return { error: limitError } as const;
  if (totals.discountInr > 0 && !discountReason) {
    return { error: "Enter a discount reason." } as const;
  }
  // Customer notes print on the invoice, so they wait for admin approval.
  const customerNotesStatus: NoteStatus = input.customerNotes.trim() ? "pending" : "none";
  await ensureMemberBillsTable();
  const result = await pool.query<{
    id: number;
    createdAt: string;
    paymentRevision: number;
    paymentAmountInr: number;
  }>(
    `WITH saved_bill AS (INSERT INTO member_bills (
       gym_id, mobile, member_name, bill_type, invoice_date, sales_rep, tax_inclusive,
       items, payments, subtotal_inr, discount_inr, tax_inr, rounding_inr, total_inr,
       paid_inr, pending_inr, discount_reason, customer_notes, internal_notes,
       created_by_staff_id, created_by_partner_id, customer_notes_status,
       employee_discount_id, employee_discount_code, payment_revision, last_payment_amount_inr
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)
     RETURNING *
     ), notice AS (
       INSERT INTO member_bill_payment_notices
         (bill_id, payment_revision, gym_id, snapshot, public_origin)
       SELECT b.id, b.payment_revision, b.gym_id, to_jsonb(b), $27
       FROM saved_bill b WHERE b.paid_inr > 0
       RETURNING bill_id
     )
     SELECT id, created_at AS "createdAt",
            payment_revision AS "paymentRevision",
            last_payment_amount_inr::float8 AS "paymentAmountInr"
     FROM saved_bill`,
    [
      gymId,
      mobile,
      input.memberName,
      input.billType,
      input.invoiceDate,
      input.salesRep,
      input.taxInclusive,
      JSON.stringify(totals.lines),
      JSON.stringify(input.payments),
      totals.subtotalInr,
      totals.discountInr,
      totals.taxInr,
      totals.roundingInr,
      totals.totalInr,
      totals.paidInr,
      totals.pendingInr,
      discountReason,
      input.customerNotes,
      input.internalNotes,
      createdBy.staffId ?? null,
      createdBy.partnerId ?? null,
      customerNotesStatus,
      employee?.id ?? null,
      employee?.code ?? "",
      totals.paidInr > 0 ? 1 : 0,
      totals.paidInr,
      publicOrigin,
    ],
  );
  return {
    id: result.rows[0]!.id,
    createdAt: result.rows[0]!.createdAt,
    ...totals,
    discountReason,
    customerNotesStatus,
    paymentRevision: result.rows[0]!.paymentRevision,
    paymentAmountInr: result.rows[0]!.paymentAmountInr,
    employeeDiscount: employee ? { name: employee.employeeName, code: employee.code } : null,
  } as const;
}

/**
 * Materialize an online PT payment as the same saved bill and invoice used by
 * CRM desk payments. The booking id makes retries and historical backfills
 * idempotent. Historical backfills do not queue a new customer notice.
 */
export async function ensureTrainerBookingMemberBill(
  bookingId: number,
  publicOrigin = "",
  queuePaymentNotice = false,
): Promise<number | null> {
  if (!Number.isSafeInteger(bookingId) || bookingId < 1) return null;
  await ensureMemberBillsTable();

  const bookingResult = await pool.query<{
    id: number;
    gym_id: number;
    mobile: string;
    member_name: string;
    package_name: string;
    service_name: string;
    amount_inr: number;
    coupon_code: string;
    coupon_discount_inr: number;
    points_redeemed_inr: number;
    sessions: number;
    duration_days: number;
    preferred_date: string;
    paid_at: Date | string | null;
    created_at: Date | string;
  }>(
    `SELECT id, gym_id, mobile, member_name, package_name, service_name,
            amount_inr, coupon_code, coupon_discount_inr, points_redeemed_inr, sessions,
            duration_days, preferred_date, paid_at, created_at
       FROM trainer_bookings
      WHERE id = $1 AND status = 'paid'
      LIMIT 1`,
    [bookingId],
  );
  const booking = bookingResult.rows[0];
  if (!booking) return null;

  const rawPaidAt = booking.paid_at ?? booking.created_at;
  const paidAt = rawPaidAt instanceof Date ? rawPaidAt : new Date(rawPaidAt);
  const effectivePaidAt = Number.isNaN(paidAt.getTime()) ? new Date() : paidAt;
  const invoiceDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(effectivePaidAt);
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(booking.preferred_date)
    ? booking.preferred_date
    : invoiceDate;
  const durationDays = Math.max(0, Number(booking.duration_days) || 0);
  const expiryDate = durationDays > 0
    ? new Date(Date.parse(`${startDate}T00:00:00Z`) + (durationDays - 1) * 86_400_000)
        .toISOString()
        .slice(0, 10)
    : "";
  const amountInr = Math.max(0, Number(booking.amount_inr) || 0);
  const discountInr = Math.max(0, Number(booking.coupon_discount_inr) || 0);
  const pointsRedeemedInr = Math.max(0, Number(booking.points_redeemed_inr) || 0);
  const billTotalInr = amountInr + pointsRedeemedInr;
  const packageName = booking.package_name.trim() || "Personal training";
  const serviceName = booking.service_name.trim() || "Personal Training";
  const sessions = Math.max(0, Number(booking.sessions) || 0);
  const line = {
    packageId: -booking.id,
    description: packageName,
    serviceName,
    duration: [
      sessions > 0 ? `${sessions} sessions` : "",
      durationDays > 0 ? `${durationDays} days` : "",
    ].filter(Boolean).join(" · "),
    startDate,
    expiryDate,
    sessions: sessions || null,
    quantity: 1,
    feeInr: billTotalInr + discountInr,
    discountValue: discountInr,
    discountType: "flat",
    taxRate: 0,
    discountInr,
    taxInr: 0,
    totalInr: billTotalInr,
  };
  const insertResult = await pool.query<{ id: number }>(
    `INSERT INTO member_bills (
       gym_id, mobile, member_name, bill_type, invoice_date, sales_rep,
       tax_inclusive, items, payments, subtotal_inr, discount_inr, tax_inr,
       rounding_inr, total_inr, paid_inr, pending_inr, discount_reason,
       customer_notes, internal_notes, created_by_staff_id, created_by_partner_id,
       customer_notes_status, employee_discount_id, employee_discount_code,
       payment_revision, last_payment_amount_inr, trainer_booking_id, created_at
     ) VALUES (
       $1, $2, $3, 'package', $4, '', true, $5::jsonb,
       $6::jsonb, $7 + $8, $8, 0, 0, $7, $7, 0, $9, '', '', NULL, NULL,
       'none', NULL, '', 1, $7, $10, $11
     )
     ON CONFLICT (trainer_booking_id) WHERE trainer_booking_id IS NOT NULL
     DO NOTHING
     RETURNING id`,
    [
      booking.gym_id,
      booking.mobile,
      booking.member_name,
      invoiceDate,
      JSON.stringify([line]),
      JSON.stringify([
        ...(amountInr > 0 ? [{ mode: "Online", amountInr }] : []),
        ...(pointsRedeemedInr > 0 ? [{ mode: "Wallet", amountInr: pointsRedeemedInr }] : []),
      ]),
      billTotalInr,
      discountInr,
      booking.coupon_code ? `Coupon ${booking.coupon_code}` : "",
      booking.id,
      effectivePaidAt,
    ],
  );
  const billResult = await pool.query<{ id: number }>(
    `SELECT id FROM member_bills WHERE trainer_booking_id = $1 LIMIT 1`,
    [booking.id],
  );
  const billId = insertResult.rows[0]?.id ?? billResult.rows[0]?.id;
  if (!billId) return null;

  if (queuePaymentNotice && billTotalInr > 0) {
    await pool.query(
      `INSERT INTO member_bill_payment_notices
         (bill_id, payment_revision, gym_id, snapshot, public_origin)
       SELECT b.id, b.payment_revision, b.gym_id, to_jsonb(b), $2
         FROM member_bills b
        WHERE b.id = $1 AND b.paid_inr > 0
       ON CONFLICT (bill_id, payment_revision) DO NOTHING`,
      [billId, publicOrigin],
    );
  }
  return billId;
}

/** Add CRM invoice records for earlier paid PT bookings without re-sending receipts. */
export async function backfillPaidTrainerBookingMemberBills(
  scope: { gymId: number } | { ownerPartnerId: number },
): Promise<void> {
  await ensureMemberBillsTable();
  const where = "gymId" in scope ? "t.gym_id = $1" : "g.owner_partner_id = $1";
  const scopeId = "gymId" in scope ? scope.gymId : scope.ownerPartnerId;
  await pool.query(
    `WITH source AS (
       SELECT t.*,
              to_char(COALESCE(t.paid_at, t.created_at) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS invoice_date,
              CASE WHEN t.preferred_date ~ '^\\d{4}-\\d{2}-\\d{2}$'
                   THEN t.preferred_date
                   ELSE to_char(COALESCE(t.paid_at, t.created_at) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')
              END AS start_date
         FROM trainer_bookings t
         JOIN gyms g ON g.id = t.gym_id
        WHERE t.status = 'paid' AND ${where}
     )
     INSERT INTO member_bills (
       gym_id, mobile, member_name, bill_type, invoice_date, sales_rep,
       tax_inclusive, items, payments, subtotal_inr, discount_inr, tax_inr,
       rounding_inr, total_inr, paid_inr, pending_inr, discount_reason,
       customer_notes, internal_notes, created_by_staff_id, created_by_partner_id,
       customer_notes_status, employee_discount_id, employee_discount_code,
       payment_revision, last_payment_amount_inr, trainer_booking_id, created_at
     )
     SELECT s.gym_id, s.mobile, s.member_name, 'package', s.invoice_date, '',
            true,
            jsonb_build_array(jsonb_build_object(
              'packageId', -s.id,
              'description', COALESCE(NULLIF(BTRIM(s.package_name), ''), 'Personal training'),
              'serviceName', COALESCE(NULLIF(BTRIM(s.service_name), ''), 'Personal Training'),
              'duration', concat_ws(' · ',
                CASE WHEN s.sessions > 0 THEN s.sessions::text || ' sessions' END,
                CASE WHEN s.duration_days > 0 THEN s.duration_days::text || ' days' END),
              'startDate', s.start_date,
              'expiryDate', CASE WHEN s.duration_days > 0
                THEN to_char(to_date(s.start_date, 'YYYY-MM-DD') + s.duration_days - 1, 'YYYY-MM-DD')
                ELSE '' END,
              'sessions', NULLIF(s.sessions, 0),
              'quantity', 1,
              'feeInr', s.amount_inr + s.points_redeemed_inr + s.coupon_discount_inr,
              'discountValue', s.coupon_discount_inr,
              'discountType', 'flat',
              'taxRate', 0,
              'discountInr', s.coupon_discount_inr,
              'taxInr', 0,
              'totalInr', s.amount_inr + s.points_redeemed_inr
            )),
            COALESCE((
              SELECT jsonb_agg(jsonb_build_object('mode', payment.mode, 'amountInr', payment.amount_inr))
                FROM (VALUES ('Online'::text, s.amount_inr), ('Wallet'::text, s.points_redeemed_inr))
                     AS payment(mode, amount_inr)
               WHERE payment.amount_inr > 0
            ), '[]'::jsonb),
            s.amount_inr + s.points_redeemed_inr + s.coupon_discount_inr,
            s.coupon_discount_inr, 0, 0,
            s.amount_inr + s.points_redeemed_inr, s.amount_inr + s.points_redeemed_inr, 0,
            CASE WHEN s.coupon_code <> '' THEN 'Coupon ' || s.coupon_code ELSE '' END,
            '', '', NULL, NULL, 'none', NULL, '', 1, s.amount_inr + s.points_redeemed_inr,
             s.id, COALESCE(s.paid_at, s.created_at)
       FROM source s
      WHERE NOT EXISTS (
        SELECT 1 FROM member_bills b WHERE b.trainer_booking_id = s.id
      )
     ON CONFLICT (trainer_booking_id) WHERE trainer_booking_id IS NOT NULL
     DO NOTHING`,
    [scopeId],
  );
}

export type MemberBillUpdateScope = { gymId: number } | { ownerPartnerId: number };

export async function updateMemberBill(
  id: number,
  scope: MemberBillUpdateScope,
  input: MemberBillInput,
  publicOrigin = "",
) {
  await ensureMemberBillsTable();
  await ensureEmployeeDiscountsTable();
  const scopeId = "gymId" in scope ? scope.gymId : scope.ownerPartnerId;
  const scopePredicate = "gymId" in scope ? "g.id = $2" : "g.owner_partner_id = $2";
  const existingResult = await pool.query<{
    gymId: number;
    employeeDiscountId: number | null;
    employeeDiscountCode: string;
    paidInr: number;
    paymentRevision: number;
    invoiceRevision: number;
    employeeName: string | null;
    linkedCode: string | null;
    discountType: "percent" | "flat" | null;
    discountValue: number | null;
    trainerBookingId: number | null;
  }>(
    `SELECT b.gym_id AS "gymId", b.paid_inr::float8 AS "paidInr",
            b.payment_revision AS "paymentRevision",
             b.invoice_revision AS "invoiceRevision",
            b.trainer_booking_id AS "trainerBookingId",
            b.employee_discount_id AS "employeeDiscountId",
            b.employee_discount_code AS "employeeDiscountCode", d.employee_name AS "employeeName",
            d.code AS "linkedCode", d.discount_type AS "discountType",
            d.discount_value::float8 AS "discountValue"
       FROM member_bills b
       JOIN gyms g ON g.id = b.gym_id
       LEFT JOIN employee_discounts d ON d.id = b.employee_discount_id
       WHERE b.id = $1 AND ${scopePredicate}`,
    [id, scopeId],
  );
  const existing = existingResult.rows[0];
  if (!existing) return { notFound: true } as const;
  if (existing.trainerBookingId !== null) {
    return { error: "Online PT invoices cannot be edited from the desk billing form." } as const;
  }

  let employee: Awaited<ReturnType<typeof findEmployeeDiscount>> = null;
  const employeeDiscountCode = input.employeeDiscountCode.trim().toUpperCase();
  if (employeeDiscountCode) {
    if (
      employeeDiscountCode === existing.employeeDiscountCode &&
      existing.employeeDiscountId !== null &&
      existing.employeeName &&
      existing.linkedCode &&
      existing.discountType &&
      existing.discountValue !== null
    ) {
      // Keep a previously applied discount stable even if it has since been
      // deactivated. A changed code must still be currently active.
      employee = {
        id: existing.employeeDiscountId,
        employeeName: existing.employeeName,
        code: existing.linkedCode,
        mobile: "",
        discountType: existing.discountType,
        discountValue: existing.discountValue,
        isActive: true,
        createdAt: "",
      };
    } else {
      employee = await findEmployeeDiscount(employeeDiscountCode);
    }
    if (!employee) return { error: "This employee discount code is not valid." } as const;
  }

  const totals = calculateMemberBill(input, employee);
  const discountReason =
    input.discountReason.trim() || (employee ? `Employee discount: ${employee.employeeName} (${employee.code})` : "");
  if (totals.paidInr > totals.totalInr) {
    return { error: "Payments cannot be more than the total due." } as const;
  }
  if (totals.discountInr > 0 && !discountReason) {
    return { error: "Enter a discount reason." } as const;
  }

  const updated = await pool.query<{
    id: number;
    customerNotesStatus: NoteStatus;
    paymentRevision: number;
    paymentAmountInr: number;
    invoiceRevision: number;
    invoiceChanged: boolean;
  }>(
    `WITH saved_bill AS (UPDATE member_bills b
        SET mobile = $3, member_name = $4, bill_type = $5, invoice_date = $6, sales_rep = $7,
            tax_inclusive = $8, items = $9::jsonb, payments = $10::jsonb,
            subtotal_inr = $11, discount_inr = $12, tax_inr = $13, rounding_inr = $14,
            total_inr = $15, paid_inr = $16, pending_inr = $17, discount_reason = $18,
            customer_notes_status = CASE
              WHEN b.customer_notes IS DISTINCT FROM $19
                THEN CASE WHEN BTRIM($19) = '' THEN 'none' ELSE 'pending' END
              ELSE b.customer_notes_status
            END,
            customer_notes = $19, internal_notes = $20,
            employee_discount_id = $21, employee_discount_code = $22,
            payment_revision = CASE WHEN $16 > b.paid_inr THEN b.payment_revision + 1 ELSE b.payment_revision END,
            last_payment_amount_inr = CASE WHEN $16 > b.paid_inr THEN $16 - b.paid_inr ELSE b.last_payment_amount_inr END,
            invoice_revision = b.invoice_revision + CASE WHEN (
              b.mobile IS DISTINCT FROM $3
              OR b.member_name IS DISTINCT FROM $4
              OR b.bill_type IS DISTINCT FROM $5
              OR b.invoice_date IS DISTINCT FROM $6
              OR b.sales_rep IS DISTINCT FROM $7
              OR b.tax_inclusive IS DISTINCT FROM $8
              OR b.items IS DISTINCT FROM $9::jsonb
              OR b.payments IS DISTINCT FROM $10::jsonb
              OR b.subtotal_inr IS DISTINCT FROM $11
              OR b.discount_inr IS DISTINCT FROM $12
              OR b.tax_inr IS DISTINCT FROM $13
              OR b.rounding_inr IS DISTINCT FROM $14
              OR b.total_inr IS DISTINCT FROM $15
              OR b.paid_inr IS DISTINCT FROM $16
              OR b.pending_inr IS DISTINCT FROM $17
              OR b.discount_reason IS DISTINCT FROM $18
              OR b.customer_notes IS DISTINCT FROM $19
              OR b.employee_discount_id IS DISTINCT FROM $21
              OR b.employee_discount_code IS DISTINCT FROM $22
            ) THEN 1 ELSE 0 END,
            email_status = CASE WHEN $16 > b.paid_inr THEN 'pending' ELSE b.email_status END,
            email_error = CASE WHEN $16 > b.paid_inr THEN NULL ELSE b.email_error END,
            email_sent_at = CASE WHEN $16 > b.paid_inr THEN NULL ELSE b.email_sent_at END,
            whatsapp_status = CASE WHEN $16 > b.paid_inr THEN 'pending' ELSE b.whatsapp_status END,
            whatsapp_error = CASE WHEN $16 > b.paid_inr THEN NULL ELSE b.whatsapp_error END,
            whatsapp_sent_at = CASE WHEN $16 > b.paid_inr THEN NULL ELSE b.whatsapp_sent_at END
       FROM gyms g
        WHERE b.id = $1 AND g.id = b.gym_id AND ${scopePredicate}
          AND b.paid_inr = $23
          AND b.payment_revision = $24
           AND b.invoice_revision = $25
        RETURNING b.*
     ), notice AS (
       INSERT INTO member_bill_payment_notices
         (bill_id, payment_revision, gym_id, snapshot, public_origin)
        SELECT b.id, b.payment_revision, b.gym_id, to_jsonb(b), $26
       FROM saved_bill b WHERE b.paid_inr > $23
       RETURNING bill_id
      ), update_notice AS (
        INSERT INTO member_bill_update_notices
          (bill_id, invoice_revision, gym_id, snapshot, public_origin)
         SELECT b.id, b.invoice_revision, b.gym_id, to_jsonb(b), $26
        FROM saved_bill b
        WHERE b.invoice_revision > $25 AND b.paid_inr <= $23
        ON CONFLICT (bill_id, invoice_revision) DO NOTHING
        RETURNING bill_id
     )
     SELECT id, customer_notes_status AS "customerNotesStatus",
            payment_revision AS "paymentRevision",
             invoice_revision AS "invoiceRevision",
             invoice_revision > $25 AS "invoiceChanged",
            CASE WHEN $16 > $23 THEN last_payment_amount_inr::float8
                 ELSE 0::float8 END AS "paymentAmountInr"
     FROM saved_bill`,
    [
      id,
      scopeId,
      input.mobile,
      input.memberName,
      input.billType,
      input.invoiceDate,
      input.salesRep,
      input.taxInclusive,
      JSON.stringify(totals.lines),
      JSON.stringify(input.payments),
      totals.subtotalInr,
      totals.discountInr,
      totals.taxInr,
      totals.roundingInr,
      totals.totalInr,
      totals.paidInr,
      totals.pendingInr,
      discountReason,
      input.customerNotes,
      input.internalNotes,
      employee?.id ?? null,
      employee?.code ?? "",
      existing.paidInr,
      existing.paymentRevision,
      existing.invoiceRevision,
      publicOrigin,
    ],
  );
  const row = updated.rows[0];
  if (!row) return { notFound: true } as const;
  return {
    id: row.id,
    ...totals,
    discountReason,
    customerNotesStatus: row.customerNotesStatus,
    paymentRevision: row.paymentRevision,
    paymentAmountInr: row.paymentAmountInr,
    invoiceRevision: row.invoiceRevision,
    invoiceChanged: row.invoiceChanged,
    employeeDiscount: employee ? { name: employee.employeeName, code: employee.code } : null,
  } as const;
}

export type NoteStatus = "none" | "pending" | "approved" | "rejected";

// ---------------------------------------------------------------------------
// Employee discounts: admin creates an employee with a discount code that
// CRM staff apply on the bill step.

export const employeeDiscountInputSchema = z.object({
  employeeName: z.string().trim().min(2).max(120),
  mobile: z.string().trim().max(20).default(""),
  code: z
    .string()
    .trim()
    .min(3)
    .max(40)
    .regex(/^[A-Za-z0-9_-]+$/, "Code can use letters, numbers, - and _ only.")
    .transform((value) => value.toUpperCase()),
  discountType: z.enum(["percent", "flat"]),
  discountValue: z.number().positive().max(10_000_000),
  isActive: z.boolean().default(true),
}).refine((value) => value.discountType !== "percent" || value.discountValue <= 100, {
  message: "A percent discount cannot be more than 100.",
  path: ["discountValue"],
});

export type EmployeeDiscountRow = {
  id: number;
  employeeName: string;
  mobile: string;
  code: string;
  discountType: "percent" | "flat";
  discountValue: number;
  isActive: boolean;
  createdAt: string;
};

let ensureEmployeePromise: Promise<void> | null = null;

export async function ensureEmployeeDiscountsTable(): Promise<void> {
  if (!ensureEmployeePromise) {
    ensureEmployeePromise = pool
      .query(`
        CREATE TABLE IF NOT EXISTS employee_discounts (
          id serial PRIMARY KEY,
          employee_name text NOT NULL,
          mobile text NOT NULL DEFAULT '',
          code text NOT NULL,
          discount_type text NOT NULL,
          discount_value numeric(12,2) NOT NULL,
          is_active boolean NOT NULL DEFAULT true,
          created_at timestamptz NOT NULL DEFAULT now()
        )
      `)
      .then(() => pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS employee_discounts_code_unique ON employee_discounts (code)`))
      .then(() => undefined)
      .catch((error: unknown) => {
        ensureEmployeePromise = null;
        throw error;
      });
  }
  await ensureEmployeePromise;
}

export const EMPLOYEE_DISCOUNT_COLUMNS = `id, employee_name AS "employeeName", mobile, code,
  discount_type AS "discountType", discount_value::float8 AS "discountValue",
  is_active AS "isActive", created_at AS "createdAt"`;

export async function findEmployeeDiscount(code: string): Promise<EmployeeDiscountRow | null> {
  await ensureEmployeeDiscountsTable();
  const result = await pool.query<EmployeeDiscountRow>(
    `SELECT ${EMPLOYEE_DISCOUNT_COLUMNS} FROM employee_discounts WHERE code = $1 AND is_active`,
    [code.trim().toUpperCase()],
  );
  return result.rows[0] ?? null;
}

export const MEMBER_BILL_LIST_COLUMNS = `b.id, b.gym_id AS "gymId", g.name AS "gymName", b.mobile,
  b.member_name AS "memberName", b.invoice_date AS "invoiceDate", b.sales_rep AS "salesRep",
  b.total_inr::float8 AS "totalInr", b.paid_inr::float8 AS "paidInr", b.pending_inr::float8 AS "pendingInr",
  b.customer_notes AS "customerNotes", b.customer_notes_status AS "customerNotesStatus",
  b.employee_discount_code AS "employeeDiscountCode", b.created_at AS "createdAt",
  b.email_status AS "emailStatus", b.email_error AS "emailError",
  b.whatsapp_status AS "whatsappStatus", b.whatsapp_error AS "whatsappError",
  b.bill_type AS "billType", b.subtotal_inr::float8 AS "subtotalInr", b.tax_inr::float8 AS "taxInr",
  b.discount_inr::float8 AS "discountInr",
  b.items AS items,
  b.trainer_booking_id AS "trainerBookingId",
  CASE WHEN b.trainer_booking_id IS NOT NULL THEN 'ptMembership' ELSE 'desk' END AS source,
  COALESCE((SELECT string_agg(i->>'description', ', ') FROM jsonb_array_elements(b.items) i), '') AS "services",
  COALESCE((SELECT string_agg(DISTINCT p->>'mode', ', ') FROM jsonb_array_elements(b.payments) p), '') AS "payModes",
  CASE WHEN b.trainer_booking_id IS NOT NULL THEN 'Online checkout'
       ELSE COALESCE((SELECT name FROM staff WHERE id = b.created_by_staff_id),
                     (SELECT name FROM partners WHERE id = b.created_by_partner_id), '')
  END AS "createdBy"`;

/** Optional ?from=&to= (YYYY-MM-DD, IST invoice date) filter for bill lists. */
export function billDateRange(query: { from?: unknown; to?: unknown }): { from: string; to: string } {
  const valid = (value: unknown) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "");
  return { from: valid(query.from) || "0000-01-01", to: valid(query.to) || "9999-12-31" };
}

/** Full bill for re-opening its invoice. `gymFilter` limits which branches the caller may read. */
export async function loadMemberBillDetail(id: number, gymFilter: { gymId: number } | { ownerPartnerId: number }) {
  await ensureMemberBillsTable();
  await ensureEmployeeDiscountsTable();
  const where = "gymId" in gymFilter ? "b.gym_id = $2" : "g.owner_partner_id = $2";
  const value = "gymId" in gymFilter ? gymFilter.gymId : gymFilter.ownerPartnerId;
  const result = await pool.query(
    `SELECT b.id AS "billId", b.gym_id AS "gymId", b.bill_type AS "billType", b.invoice_date AS "invoiceDate", b.created_at AS "createdAt",
            b.sales_rep AS "salesRep", g.name AS "branchName", COALESCE(g.address, '') AS "branchAddress",
            b.member_name AS "memberName", b.mobile, b.tax_inclusive AS "taxInclusive", b.items AS "lines",
            b.payments, b.subtotal_inr::float8 AS "subtotalInr", b.discount_inr::float8 AS "discountInr",
            b.tax_inr::float8 AS "taxInr", b.rounding_inr::float8 AS "roundingInr", b.total_inr::float8 AS "totalInr",
            b.paid_inr::float8 AS "paidInr", b.pending_inr::float8 AS "pendingInr", b.discount_reason AS "discountReason",
            b.internal_notes AS "internalNotes", b.customer_notes AS "editableCustomerNotes",
            b.employee_discount_code AS "employeeDiscountCode", d.employee_name AS "employeeName",
            d.discount_type AS "employeeDiscountType", d.discount_value::float8 AS "employeeDiscountValue",
            b.payment_revision AS "paymentRevision",
            b.last_payment_amount_inr::float8 AS "paymentAmountInr",
            CASE WHEN b.customer_notes_status = 'approved' THEN b.customer_notes ELSE '' END AS "customerNotes",
            CASE WHEN b.trainer_booking_id IS NOT NULL THEN 'Online checkout'
                 ELSE COALESCE(st.name, p.name, '') END AS "createdBy"
       FROM member_bills b
       JOIN gyms g ON g.id = b.gym_id
       LEFT JOIN staff st ON st.id = b.created_by_staff_id
       LEFT JOIN partners p ON p.id = b.created_by_partner_id
        LEFT JOIN employee_discounts d ON d.id = b.employee_discount_id
      WHERE b.id = $1 AND ${where}`,
    [id, value],
  );
  const row = result.rows[0];
  if (!row) return null;
  // Email lives on the saved Sales member profile (if any).
  const profile = await pool
    .query<{ email: string | null; whatsappOptIn: boolean | null }>(
      `SELECT profile->>'email' AS email,
              (profile->>'whatsapp' = 'true') AS "whatsappOptIn"
         FROM sales_member_profiles
        WHERE gym_id = (SELECT gym_id FROM member_bills WHERE id = $1) AND mobile = $2`,
      [id, row.mobile],
    )
    .catch(() => ({ rows: [] as { email: string | null; whatsappOptIn: boolean | null }[] }));
  const {
    internalNotes,
    editableCustomerNotes,
    employeeDiscountCode,
    employeeName,
    employeeDiscountType,
    employeeDiscountValue,
    ...invoice
  } = row;
  return {
    ...invoice,
    email: profile.rows[0]?.email ?? "",
    whatsappOptIn: profile.rows[0]?.whatsappOptIn === true,
    editData: {
      billType: row.billType,
      invoiceDate: row.invoiceDate,
      salesRep: row.salesRep,
      memberName: row.memberName,
      mobile: row.mobile,
      taxInclusive: row.taxInclusive,
      items: row.lines,
      payments: row.payments,
      discountReason: row.discountReason,
      customerNotes: editableCustomerNotes,
      internalNotes,
      employeeDiscountCode,
      employeeDiscount:
        employeeName && employeeDiscountType && employeeDiscountValue != null
          ? {
              code: employeeDiscountCode,
              employeeName,
              discountType: employeeDiscountType,
              discountValue: employeeDiscountValue,
            }
          : null,
    },
  };
}
