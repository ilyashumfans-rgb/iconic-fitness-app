import { pool } from "@workspace/db";
import {
  fetchYoactivBranchMemberDetail,
  type YoactivMembership,
} from "./yoactiv";
import { getMessagingConfig } from "./messaging";
import { logger } from "./logger";
import { ensureSalesMemberProfilesTable } from "./salesMemberProfiles";
import { renderInvoicePdf, type InvoicePdfData } from "./memberBillInvoicePdf";
import { createInvoiceDocumentUrl } from "./invoiceDocument";
import {
  sendSmtpInvoiceEmail,
  sendW4uInvoiceDocumentTemplate,
} from "./invoiceDeliveryChannels";

const MAX_ATTEMPTS = 10;
const LEASE_MS = 2 * 60_000;

export type SalesInvoiceBooking = {
  id: number;
  branchId: number;
  memberName: string;
  mobile: string;
  gymName: string;
  packageName: string;
  serviceName: string;
  startDate: string;
  paidAt: Date | string | null;
};

export type SalesInvoiceSnapshot = {
  billId: string;
  planName: string;
  serviceName: string;
  branchName: string;
  status: string;
  invoiceDate: string | null;
  startDate: string | null;
  expiryDate: string | null;
  amountInr: number;
  discountInr: number | null;
  memberName: string;
  memberMobile: string;
  paymentReceivedInr?: number;
};

export function parseSalesInvoiceSnapshot(value: unknown): SalesInvoiceSnapshot | null {
  let candidate = value;
  if (typeof candidate === "string") {
    try {
      candidate = JSON.parse(candidate) as unknown;
    } catch {
      return null;
    }
  }
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
  const snapshot = candidate as Record<string, unknown>;
  const requiredStrings = [
    "billId",
    "planName",
    "serviceName",
    "branchName",
    "status",
    "memberName",
    "memberMobile",
  ] as const;
  if (
    requiredStrings.some((key) => typeof snapshot[key] !== "string") ||
    typeof snapshot.amountInr !== "number" ||
    !Number.isFinite(snapshot.amountInr)
  ) {
    return null;
  }
  const nullableString = (key: "invoiceDate" | "startDate" | "expiryDate") =>
    typeof snapshot[key] === "string" || snapshot[key] === null
      ? snapshot[key] as string | null
      : null;
  const discountInr = snapshot.discountInr;
  const paymentReceivedInr = snapshot.paymentReceivedInr;
  return {
    billId: snapshot.billId as string,
    planName: snapshot.planName as string,
    serviceName: snapshot.serviceName as string,
    branchName: snapshot.branchName as string,
    status: snapshot.status as string,
    invoiceDate: nullableString("invoiceDate"),
    startDate: nullableString("startDate"),
    expiryDate: nullableString("expiryDate"),
    amountInr: snapshot.amountInr,
    discountInr:
      typeof discountInr === "number" && Number.isFinite(discountInr)
        ? discountInr
        : null,
    memberName: snapshot.memberName as string,
    memberMobile: snapshot.memberMobile as string,
    ...(typeof paymentReceivedInr === "number" && Number.isFinite(paymentReceivedInr)
      ? { paymentReceivedInr }
      : {}),
  };
}

type MembershipInvoiceCandidate = Pick<
  YoactivMembership,
  | "branchId"
  | "branchName"
  | "serviceName"
  | "planName"
  | "status"
  | "startDate"
  | "expiryDate"
  | "billId"
  | "invoiceDate"
  | "amountInr"
  | "discountInr"
>;

export function matchSalesInvoice(
  booking: SalesInvoiceBooking,
  memberships: MembershipInvoiceCandidate[],
): MembershipInvoiceCandidate | null {
  const expectedNames = new Set(
    [booking.packageName, booking.serviceName]
      .map((name) => name.trim().toLocaleLowerCase())
      .filter(Boolean),
  );
  return (
    memberships.find((membership) => {
      const names = [membership.planName, membership.serviceName]
        .map((name) => name.trim().toLocaleLowerCase());
      return (
        membership.branchId === booking.branchId &&
        membership.startDate === booking.startDate &&
        !!membership.billId.trim() &&
        names.some((name) => expectedNames.has(name))
      );
    }) ?? null
  );
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatInr(value: number | null): string {
  return typeof value === "number" && Number.isFinite(value)
    ? `₹${Math.round(value).toLocaleString("en-IN")}`
    : "—";
}

function invoiceDateLabel(value: string | null): string {
  if (!value) return "—";
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(date);
}

export function renderSalesInvoiceEmail(invoice: SalesInvoiceSnapshot): {
  html: string;
  text: string;
  subject: string;
} {
  const memberName = escapeHtml(invoice.memberName || "Member");
  const billId = escapeHtml(invoice.billId);
  const branchName = escapeHtml(invoice.branchName || "—");
  const service = escapeHtml(
    invoice.serviceName
      ? `${invoice.serviceName} — ${invoice.planName}`
      : invoice.planName,
  );
  const amount = formatInr(invoice.paymentReceivedInr ?? invoice.amountInr);
  const discount =
    typeof invoice.discountInr === "number" && invoice.discountInr > 0
      ? `<tr><td>Discount</td><td style="text-align:right">${formatInr(invoice.discountInr)}</td></tr>`
      : "";
  const startDate = invoiceDateLabel(invoice.startDate);
  const expiryDate = invoiceDateLabel(invoice.expiryDate);
  const issuedDate = invoiceDateLabel(invoice.invoiceDate);
  return {
    subject: `Your Iconic Fitness invoice ${invoice.billId}`,
    html: `<!doctype html><html><body style="margin:0;background:#f5f6f3;font-family:Arial,sans-serif;color:#20241e;padding:24px">
<main style="max-width:620px;margin:0 auto;background:#fff;border:1px solid #e5e7e1;border-radius:12px;padding:28px">
<p style="font-size:13px;font-weight:bold;letter-spacing:2px;color:#df6138">ICONIC FITNESS</p>
<h1 style="font-size:22px;margin:18px 0 8px">Your invoice is ready</h1>
<p style="font-size:14px;line-height:1.6">Hello ${memberName}, your membership payment is confirmed. Here are the bill details.</p>
<table style="width:100%;border-collapse:collapse;margin-top:20px;font-size:14px">
<tr><td style="padding:10px 0;border-bottom:1px solid #eee">Bill number</td><td style="padding:10px 0;border-bottom:1px solid #eee;text-align:right"><strong>${billId}</strong></td></tr>
<tr><td style="padding:10px 0;border-bottom:1px solid #eee">Invoice date</td><td style="padding:10px 0;border-bottom:1px solid #eee;text-align:right">${issuedDate}</td></tr>
<tr><td style="padding:10px 0;border-bottom:1px solid #eee">Branch</td><td style="padding:10px 0;border-bottom:1px solid #eee;text-align:right">${branchName}</td></tr>
<tr><td style="padding:10px 0;border-bottom:1px solid #eee">Membership</td><td style="padding:10px 0;border-bottom:1px solid #eee;text-align:right">${service}</td></tr>
<tr><td style="padding:10px 0;border-bottom:1px solid #eee">Membership period</td><td style="padding:10px 0;border-bottom:1px solid #eee;text-align:right">${startDate} – ${expiryDate}</td></tr>
${discount}
<tr><td style="padding:12px 0;font-size:16px"><strong>Total paid</strong></td><td style="padding:12px 0;text-align:right;font-size:16px"><strong>${amount}</strong></td></tr>
</table>
<p style="font-size:12px;color:#70766d;line-height:1.5;margin-top:24px">For billing questions, please contact your branch${invoice.branchName ? ` (${branchName})` : ""}.</p>
</main></body></html>`,
    text: [
      `Hello ${invoice.memberName || "Member"}, your Iconic Fitness membership payment is confirmed.`,
      `Bill number: ${invoice.billId}`,
      `Invoice date: ${issuedDate}`,
      `Branch: ${invoice.branchName || "—"}`,
      `Membership: ${invoice.serviceName ? `${invoice.serviceName} — ${invoice.planName}` : invoice.planName}`,
      `Membership period: ${startDate} – ${expiryDate}`,
      `Payment received: ${amount}`,
    ].join("\n"),
  };
}

export function salesInvoicePdfData(
  invoice: SalesInvoiceSnapshot,
): InvoicePdfData {
  const discountInr = Math.max(0, Number(invoice.discountInr) || 0);
  return {
    billId: invoice.billId,
    invoiceDate: invoice.invoiceDate || "",
    branchName: invoice.branchName || "Iconic Fitness",
    branchAddress: "",
    memberName: invoice.memberName || "Member",
    mobile: invoice.memberMobile || "",
    lines: [{
      description: invoice.planName || "Membership",
      serviceName: invoice.serviceName || "",
      duration: "",
      startDate: invoice.startDate || "",
      expiryDate: invoice.expiryDate || "",
      quantity: 1,
      feeInr: invoice.amountInr + discountInr,
      discountInr,
      taxRate: 0,
      taxInr: 0,
      totalInr: invoice.amountInr,
    }],
    subtotalInr: invoice.amountInr + discountInr,
    discountInr,
    taxInr: 0,
    roundingInr: 0,
    totalInr: invoice.amountInr,
    paidInr: invoice.amountInr,
    paymentReceivedInr: invoice.paymentReceivedInr ?? invoice.amountInr,
    pendingInr: 0,
    payments: [{ mode: "Online", amountInr: invoice.paymentReceivedInr ?? invoice.amountInr }],
    discountReason: discountInr > 0 ? "Online discount applied" : "",
    customerNotes: "",
  };
}

export async function createPaidSalesInvoiceDocumentUrl(
  bookingId: number,
  publicOrigin: string,
): Promise<string | null> {
  await ensureSalesInvoiceDeliverySchema();
  const { rows } = await pool.query<{
    invoice_status: string;
    invoice_data: unknown;
  }>(
    `SELECT d.invoice_status, d.invoice_data
       FROM package_bookings b
       JOIN sales_invoice_deliveries d ON d.package_booking_id = b.id
      WHERE b.id = $1 AND b.status = 'paid'
      LIMIT 1`,
    [bookingId],
  );
  const delivery = rows[0];
  if (delivery?.invoice_status !== "ready") return null;
  const invoice = parseSalesInvoiceSnapshot(delivery.invoice_data);
  if (!invoice) return null;
  return createInvoiceDocumentUrl(salesInvoicePdfData(invoice), publicOrigin);
}

/** Explicit staff delivery; does not re-send unrelated channels. */
export async function deliverPaidSalesInvoice(
  bookingId: number,
  channel: "email" | "whatsapp",
  publicOrigin: string,
): Promise<{ status: "sent" | "failed" | "needs_setup" | "skipped"; error?: string }> {
  await ensureSalesInvoiceDeliverySchema();
  const { rows } = await pool.query<{
    invoice_data: unknown;
    email: string;
    whatsapp_opt_in: boolean;
    profile: unknown;
  }>(
    `SELECT d.invoice_data,
            COALESCE(NULLIF(d.recipient_email, ''), NULLIF(b.email, ''), u.email, '') AS email,
            d.whatsapp_opt_in, p.profile
       FROM package_bookings b
       JOIN sales_invoice_deliveries d ON d.package_booking_id = b.id
       LEFT JOIN users u ON u.id = b.user_id
       LEFT JOIN sales_member_profiles p ON p.gym_id = b.gym_id AND p.mobile = b.mobile
      WHERE b.id = $1 AND b.status = 'paid' LIMIT 1`,
    [bookingId],
  );
  const row = rows[0];
  const invoice = parseSalesInvoiceSnapshot(row?.invoice_data);
  if (!row || !invoice) {
    return { status: "failed", error: "Invoice is not ready yet. Please refresh and try again." };
  }
  const profile = parseProfile(row.profile);
  const email = (typeof profile.email === "string" ? profile.email.trim() : "") || row.email;
  if (channel === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { status: "skipped", error: "No valid email address was saved for this member." };
  }
  if (channel === "whatsapp" && profile.whatsapp !== true && row.whatsapp_opt_in !== true) {
    return { status: "skipped", error: "WhatsApp opt-in was not recorded for this member." };
  }
  // Fixed identifiers only. Manual resends are independent of the automatic first send.
  const statusColumn = channel === "email" ? "email_status" : "whatsapp_status";
  const errorColumn = channel === "email" ? "email_error" : "whatsapp_error";
  const manualColumn = channel === "email" ? "manual_email_status" : "manual_whatsapp_status";
  const claim = await pool.query(
    `UPDATE sales_invoice_deliveries
        SET ${manualColumn} = 'sending', lease_until = now() + interval '2 minutes'
      WHERE package_booking_id = $1
        AND ${manualColumn} NOT IN ('sent', 'sending')
        AND (lease_until IS NULL OR lease_until < now())
      RETURNING package_booking_id`,
    [bookingId],
  );
  if (!claim.rows.length) {
    return { status: "skipped", error: "This invoice was already resent, or delivery is currently in progress. Refresh to see its status." };
  }
  try {
    if (channel === "email") {
      await sendInvoiceEmail(email, invoice);
    } else {
      const documentUrl = await createInvoiceDocumentUrl(salesInvoicePdfData(invoice), publicOrigin);
      const config = await getMessagingConfig();
      await sendW4uInvoiceDocumentTemplate({
        phone: invoice.memberMobile,
        billId: invoice.billId,
        documentUrl,
        templateName: config.w4uInvoiceTemplateName,
        memberName: invoice.memberName,
        paymentAmountInr: invoice.paymentReceivedInr ?? invoice.amountInr,
        membershipNumber: invoice.billId,
        receiptReference: "PDF attached",
      });
    }
    await pool.query(
      `UPDATE sales_invoice_deliveries SET ${statusColumn} = 'sent',
         ${manualColumn} = 'sent', lease_until = NULL,
         ${errorColumn} = NULL, updated_at = now() WHERE package_booking_id = $1`,
      [bookingId],
    );
    return { status: "sent" };
  } catch (error) {
    await pool.query(
      `UPDATE sales_invoice_deliveries SET ${manualColumn} = 'failed',
         lease_until = NULL, updated_at = now() WHERE package_booking_id = $1`,
      [bookingId],
    );
    return {
      status: error && typeof error === "object" && "needsSetup" in error ? "needs_setup" : "failed",
      error: error instanceof Error ? error.message : "Invoice delivery failed.",
    };
  }
}

export async function ensureSalesInvoiceDeliverySchema(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sales_invoice_deliveries (
      package_booking_id integer PRIMARY KEY REFERENCES package_bookings(id) ON DELETE CASCADE,
      invoice_status text NOT NULL DEFAULT 'pending',
      invoice_number text NOT NULL DEFAULT '',
      invoice_data jsonb,
      email_status text NOT NULL DEFAULT 'pending',
      whatsapp_status text NOT NULL DEFAULT 'pending',
      email_error text,
      whatsapp_error text,
      attempts integer NOT NULL DEFAULT 0,
      lease_until timestamptz,
      next_attempt_at timestamptz DEFAULT now(),
      public_origin text NOT NULL DEFAULT '',
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await pool.query(`
    ALTER TABLE sales_invoice_deliveries
      ADD COLUMN IF NOT EXISTS partner_id integer,
      ADD COLUMN IF NOT EXISTS recipient_email text,
      ADD COLUMN IF NOT EXISTS manual_email_status text NOT NULL DEFAULT 'pending',
      ADD COLUMN IF NOT EXISTS manual_whatsapp_status text NOT NULL DEFAULT 'pending',
      ADD COLUMN IF NOT EXISTS whatsapp_opt_in boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS public_origin text NOT NULL DEFAULT ''
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS sales_invoice_deliveries_retry_idx
    ON sales_invoice_deliveries (next_attempt_at)
    WHERE next_attempt_at IS NOT NULL
  `);
}

export async function queueSalesInvoiceDelivery(
  bookingId: number,
  publicOrigin = "",
): Promise<void> {
  await ensureSalesInvoiceDeliverySchema();
  await pool.query(
    `INSERT INTO sales_invoice_deliveries (package_booking_id)
     SELECT b.id
     FROM package_bookings b
     WHERE b.id = $1 AND b.status = 'paid'
     ON CONFLICT (package_booking_id) DO NOTHING`,
    [bookingId],
  );
  if (publicOrigin) {
    await pool.query(
      `UPDATE sales_invoice_deliveries SET public_origin = $2 WHERE package_booking_id = $1`,
      [bookingId, publicOrigin],
    );
  }
}

function toSnapshot(
  booking: SalesInvoiceBooking,
  membership: MembershipInvoiceCandidate,
): SalesInvoiceSnapshot {
  if (typeof membership.amountInr !== "number" || !Number.isFinite(membership.amountInr))
    throw new Error("The gym billing system has not returned the invoice amount yet.");
  const paidAt =
    booking.paidAt instanceof Date
      ? booking.paidAt.toISOString().slice(0, 10)
      : typeof booking.paidAt === "string"
        ? booking.paidAt.slice(0, 10)
        : null;
  return {
    billId: membership.billId.trim(),
    planName: membership.planName || booking.packageName,
    serviceName: membership.serviceName || booking.serviceName,
    branchName: membership.branchName || booking.gymName,
    status: membership.status,
    invoiceDate: membership.invoiceDate || paidAt,
    startDate: membership.startDate || booking.startDate,
    expiryDate: membership.expiryDate,
    amountInr: membership.amountInr,
    discountInr: membership.discountInr,
    memberName: booking.memberName,
    memberMobile: booking.mobile,
  };
}

type Profile = { email?: unknown; whatsapp?: unknown };

function parseProfile(value: unknown): Profile {
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as Profile;
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" ? (value as Profile) : {};
}

async function sendInvoiceEmail(
  email: string,
  invoice: SalesInvoiceSnapshot,
): Promise<string> {
  const message = renderSalesInvoiceEmail(invoice);
  const pdf = await renderInvoicePdf(salesInvoicePdfData(invoice));
  await sendSmtpInvoiceEmail({
    to: email,
    subject: message.subject,
    html: message.html,
    text: message.text,
    pdf,
    filename: `Invoice-${invoice.billId.replace(/[^A-Za-z0-9._-]/g, "_")}.pdf`,
  });
  return "";
}

async function processOneSalesInvoiceDelivery(bookingId: number): Promise<void> {
  const claimed = await pool.query<{ attempts: number }>(
    `UPDATE sales_invoice_deliveries
     SET lease_until = now() + ($2::text || ' milliseconds')::interval,
         attempts = attempts + 1,
         updated_at = now()
     WHERE package_booking_id = $1
       AND attempts < $3
       AND next_attempt_at <= now()
       AND (lease_until IS NULL OR lease_until < now())
     RETURNING attempts`,
    [bookingId, LEASE_MS, MAX_ATTEMPTS],
  );
  if (!claimed.rowCount) return;
  const attempt = claimed.rows[0].attempts;

  try {
    await ensureSalesMemberProfilesTable();
    const { rows } = await pool.query<{
      id: number;
      branch_id: number;
      booking_email: string | null;
      amount_inr: number;
      coupon_discount_inr: number;
      duration_days: number | null;
      member_name: string;
      mobile: string;
      gym_name: string;
      package_name: string;
      service_name: string;
      start_date: string;
      paid_at: Date | string | null;
      profile: unknown;
      invoice_data: unknown;
      email_status: string;
      whatsapp_status: string;
      recipient_email: string | null;
      whatsapp_opt_in: boolean | null;
      public_origin: string;
    }>(
      `SELECT b.id, b.branch_id, COALESCE(NULLIF(b.email, ''), u.email, '') AS booking_email,
              b.amount_inr, b.coupon_discount_inr, b.duration_days, b.member_name, b.mobile, b.gym_name,
              b.package_name, b.service_name, b.start_date, b.paid_at,
              p.profile,
              d.invoice_data, d.email_status, d.whatsapp_status,
              d.recipient_email, d.whatsapp_opt_in, d.public_origin
       FROM package_bookings b
       LEFT JOIN users u ON u.id = b.user_id
       LEFT JOIN sales_member_profiles p ON p.gym_id = b.gym_id AND p.mobile = b.mobile
       JOIN sales_invoice_deliveries d ON d.package_booking_id = b.id
       WHERE b.id = $1 AND b.status = 'paid'
       LIMIT 1`,
      [bookingId],
    );
    const row = rows[0];
    if (!row) {
      await pool.query(
        `UPDATE sales_invoice_deliveries
         SET invoice_status = 'failed', email_status = 'skipped',
             whatsapp_status = 'skipped', email_error = 'Sales enrollment not found',
             whatsapp_error = 'Sales enrollment not found',
             next_attempt_at = NULL, lease_until = NULL, updated_at = now()
         WHERE package_booking_id = $1`,
        [bookingId],
      );
      return;
    }

    const booking: SalesInvoiceBooking = {
      id: row.id,
      branchId: row.branch_id,
      memberName: row.member_name,
      mobile: row.mobile,
      gymName: row.gym_name,
      packageName: row.package_name,
      serviceName: row.service_name,
      startDate: row.start_date,
      paidAt: row.paid_at,
    };
    let invoice: SalesInvoiceSnapshot | null = null;
    if (row.invoice_data) {
      invoice =
        typeof row.invoice_data === "string"
          ? (JSON.parse(row.invoice_data) as SalesInvoiceSnapshot)
          : (row.invoice_data as SalesInvoiceSnapshot);
    } else if (row.branch_id === 0) {
      // Locally billed plan (e.g. Electronic City via Airpay): our own record is the invoice.
      const paidDate =
        row.paid_at instanceof Date
          ? row.paid_at.toISOString().slice(0, 10)
          : typeof row.paid_at === "string" ? row.paid_at.slice(0, 10) : null;
      const start = String(row.start_date).slice(0, 10);
      const days = Number(row.duration_days) || 0;
      const expiry = days > 0 && /^\d{4}-\d{2}-\d{2}$/.test(start)
        ? new Date(Date.parse(`${start}T00:00:00Z`) + (days - 1) * 86_400_000).toISOString().slice(0, 10)
        : null;
      invoice = {
        billId: `ICF-${row.id}`,
        planName: row.package_name,
        serviceName: row.service_name,
        branchName: row.gym_name,
        status: "Active",
        invoiceDate: paidDate,
        startDate: start,
        expiryDate: expiry,
        amountInr: row.amount_inr,
        discountInr: row.coupon_discount_inr || null,
        memberName: row.member_name,
        memberMobile: row.mobile,
      };
      await pool.query(
        `UPDATE sales_invoice_deliveries
         SET invoice_status = 'ready', invoice_number = $2,
             invoice_data = $3::jsonb, updated_at = now()
         WHERE package_booking_id = $1`,
        [bookingId, invoice.billId, JSON.stringify(invoice)],
      );
    } else {
      const member = await fetchYoactivBranchMemberDetail(
        booking.branchId,
        booking.mobile,
      );
      const match = member
        ? matchSalesInvoice(booking, member.memberships)
        : null;
      if (!match) {
        throw new Error("The paid membership invoice is not available from the branch billing system yet.");
      }
      invoice = toSnapshot(booking, match);
      invoice.paymentReceivedInr = Number(row.amount_inr);
      await pool.query(
        `UPDATE sales_invoice_deliveries
         SET invoice_status = 'ready', invoice_number = $2,
             invoice_data = $3::jsonb, updated_at = now()
         WHERE package_booking_id = $1`,
        [bookingId, invoice.billId, JSON.stringify(invoice)],
      );
    }

    const profile = parseProfile(row.profile);
    const config = await getMessagingConfig();
    let emailStatus = row.email_status;
    let whatsappStatus = row.whatsapp_status;
    let emailError: string | null = null;
    let whatsappError: string | null = null;

    if (emailStatus !== "sent" && emailStatus !== "skipped") {
      const email =
        (typeof profile.email === "string" ? profile.email.trim() : "") ||
        (row.recipient_email ?? "").trim() ||
        (row.booking_email ?? "").trim();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        emailStatus = "skipped";
        emailError = "No valid email address was saved for this member.";
      } else {
        try {
          await sendInvoiceEmail(
            email,
            invoice,
          );
          emailStatus = "sent";
        } catch (error) {
          const needsSetup = error && typeof error === "object" && "needsSetup" in error;
          emailStatus = needsSetup ? "needs_setup" : "failed";
          emailError = error instanceof Error ? error.message : String(error);
        }
      }
    }

    if (whatsappStatus !== "sent" && whatsappStatus !== "skipped") {
      if (profile.whatsapp !== true && row.whatsapp_opt_in !== true) {
        whatsappStatus = "skipped";
        whatsappError = "WhatsApp opt-in was not recorded.";
      } else {
        try {
          if (!row.public_origin) throw Object.assign(new Error("Public invoice links are not configured."), { needsSetup: true });
          const documentUrl = await createInvoiceDocumentUrl(salesInvoicePdfData(invoice), row.public_origin);
          await sendW4uInvoiceDocumentTemplate({
            phone: invoice.memberMobile,
            billId: invoice.billId,
            documentUrl,
            templateName: config.w4uInvoiceTemplateName,
            memberName: invoice.memberName,
            paymentAmountInr: invoice.paymentReceivedInr ?? invoice.amountInr,
            membershipNumber: invoice.billId,
            receiptReference: "PDF attached",
          });
          whatsappStatus = "sent";
        } catch (error) {
          const needsSetup = error && typeof error === "object" && "needsSetup" in error;
          whatsappStatus = needsSetup ? "needs_setup" : "failed";
          whatsappError = error instanceof Error ? error.message : String(error);
        }
      }
    }

    const retryNeeded = ["failed", "needs_setup"].includes(emailStatus) ||
      ["failed", "needs_setup"].includes(whatsappStatus);
    await pool.query(
      `UPDATE sales_invoice_deliveries
       SET invoice_status = 'ready',
           email_status = $2, whatsapp_status = $3,
           email_error = $4, whatsapp_error = $5,
           next_attempt_at = CASE
             WHEN $6::boolean AND attempts < $7 THEN now() + interval '2 minutes'
             ELSE NULL
           END,
           lease_until = NULL, updated_at = now()
       WHERE package_booking_id = $1`,
      [
        bookingId,
        emailStatus,
        whatsappStatus,
        emailError,
        whatsappError,
        retryNeeded,
        MAX_ATTEMPTS,
      ],
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Invoice delivery failed.";
    await pool.query(
      `UPDATE sales_invoice_deliveries
       SET invoice_status = CASE WHEN invoice_data IS NULL THEN 'failed' ELSE invoice_status END,
           email_error = CASE WHEN invoice_data IS NULL THEN $2 ELSE email_error END,
           next_attempt_at = CASE WHEN attempts < $3 THEN now() + interval '2 minutes' ELSE NULL END,
           lease_until = NULL, updated_at = now()
       WHERE package_booking_id = $1`,
      [bookingId, message, MAX_ATTEMPTS],
    );
    logger.warn({ bookingId, error: message }, "Sales invoice delivery will be retried");
  }
}

export async function processSalesInvoiceDelivery(
  bookingId: number,
  publicOrigin = "",
): Promise<void> {
  await ensureSalesInvoiceDeliverySchema();
  await pool.query(
    `INSERT INTO sales_invoice_deliveries (package_booking_id)
     SELECT b.id
     FROM package_bookings b
     WHERE b.id = $1 AND b.status = 'paid'
     ON CONFLICT (package_booking_id) DO NOTHING`,
    [bookingId],
  );
  if (publicOrigin) {
    await pool.query(
      `UPDATE sales_invoice_deliveries SET public_origin = $2 WHERE package_booking_id = $1`,
      [bookingId, publicOrigin],
    );
  }
  await processOneSalesInvoiceDelivery(bookingId);
}

let scheduler: NodeJS.Timeout | null = null;

export function startSalesInvoiceDeliveryScheduler(): void {
  if (scheduler) return;
  const run = async () => {
    try {
      await ensureSalesInvoiceDeliverySchema();
      const { rows } = await pool.query<{ package_booking_id: number }>(
        `SELECT d.package_booking_id
         FROM sales_invoice_deliveries d
         JOIN package_bookings b ON b.id = d.package_booking_id
         WHERE b.status = 'paid'
           AND d.attempts < $1
           AND d.next_attempt_at <= now()
           AND (d.lease_until IS NULL OR d.lease_until < now())
         ORDER BY d.updated_at ASC
         LIMIT 20`,
        [MAX_ATTEMPTS],
      );
      await Promise.all(
        rows.map((row) =>
          processOneSalesInvoiceDelivery(row.package_booking_id),
        ),
      );
    } catch (error) {
      logger.error({ err: error }, "Sales invoice delivery scheduler failed");
    }
  };
  void run();
  scheduler = setInterval(() => void run(), 30_000);
  scheduler.unref();
}

