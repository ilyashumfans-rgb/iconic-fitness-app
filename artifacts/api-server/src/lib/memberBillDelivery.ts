import { pool } from "@workspace/db";
import { getMessagingConfig, sendInvoiceUpdateSms } from "./messaging";
import { ensureMemberBillsTable, loadMemberBillDetail } from "./memberBills";
import { renderMemberBillInvoicePdf, type MemberBillPdfData } from "./memberBillInvoicePdf";
import { normalizeOtpPhone } from "./whatsappOtp";
import { createInvoiceDocumentUrl } from "./invoiceDocument";
import { logger } from "./logger";
import { ensureBillRecipientProfile } from "./salesMemberProfiles";
import {
  sendSmtpInvoiceEmail,
  sendW4uInvoiceDocumentTemplate,
} from "./invoiceDeliveryChannels";

export type MemberBillDeliveryChannel = "email" | "whatsapp";
export type MemberBillDeliveryStatus =
  | "pending"
  | "sending"
  | "sent"
  | "failed"
  | "needs_setup"
  | "skipped";
export type MemberBillUpdateDeliveryChannel = "email" | "sms";

export type GymFilter = { gymId: number } | { ownerPartnerId: number };
type DeliveryColumns = {
  status: "email_status" | "whatsapp_status";
  attempts: "email_attempts" | "whatsapp_attempts";
  error: "email_error" | "whatsapp_error";
  sentAt: "email_sent_at" | "whatsapp_sent_at";
};

const deliveryColumns: Record<MemberBillDeliveryChannel, DeliveryColumns> = {
  email: {
    status: "email_status",
    attempts: "email_attempts",
    error: "email_error",
    sentAt: "email_sent_at",
  },
  whatsapp: {
    status: "whatsapp_status",
    attempts: "whatsapp_attempts",
    error: "whatsapp_error",
    sentAt: "whatsapp_sent_at",
  },
};
type UpdateDeliveryColumns = {
  status: "email_status" | "sms_status";
  attempts: "email_attempts" | "sms_attempts";
  error: "email_error" | "sms_error";
  sentAt: "email_sent_at" | "sms_sent_at";
};
const updateDeliveryColumns: Record<MemberBillUpdateDeliveryChannel, UpdateDeliveryColumns> = {
  email: { status: "email_status", attempts: "email_attempts", error: "email_error", sentAt: "email_sent_at" },
  sms: { status: "sms_status", attempts: "sms_attempts", error: "sms_error", sentAt: "sms_sent_at" },
};

function toMemberBillPdfData(bill: Record<string, any>): MemberBillPdfData {
  return {
    billId: Number(bill.billId),
    invoiceDate: String(bill.invoiceDate ?? ""),
    branchName: String(bill.branchName ?? ""),
    branchAddress: String(bill.branchAddress ?? ""),
    memberName: String(bill.memberName ?? ""),
    mobile: String(bill.mobile ?? ""),
    email: typeof bill.email === "string" ? bill.email : "",
    billType: String(bill.billType ?? ""),
    createdAt: typeof bill.createdAt === "string" ? bill.createdAt : undefined,
    createdBy: String(bill.createdBy ?? ""),
    salesRep: String(bill.salesRep ?? ""),
    lines: Array.isArray(bill.lines) ? bill.lines : [],
    subtotalInr: Number(bill.subtotalInr ?? 0),
    discountInr: Number(bill.discountInr ?? 0),
    taxInr: Number(bill.taxInr ?? 0),
    roundingInr: Number(bill.roundingInr ?? 0),
    totalInr: Number(bill.totalInr ?? 0),
    paidInr: Number(bill.paidInr ?? 0),
    pendingInr: Number(bill.pendingInr ?? 0),
    payments: Array.isArray(bill.payments) ? bill.payments : [],
    discountReason: String(bill.discountReason ?? ""),
    customerNotes: String(bill.customerNotes ?? ""),
  };
}

async function updateDelivery(
  billId: number,
  gymId: number,
  channel: MemberBillDeliveryChannel,
  status: MemberBillDeliveryStatus,
  error: string | null,
  paymentRevision: number,
): Promise<void> {
  const columns = deliveryColumns[channel];
  await pool.query(
    `UPDATE member_bill_payment_notices
     SET ${columns.status} = $3,
         ${columns.error} = $4,
         ${columns.sentAt} = CASE WHEN $3 = 'sent' THEN now() ELSE NULL END,
         updated_at = now()
     WHERE bill_id = $1 AND gym_id = $2 AND payment_revision = $5`,
    [billId, gymId, status, error?.slice(0, 500) ?? null, paymentRevision],
  );
  await pool.query(
    `UPDATE member_bills
     SET ${columns.status} = $3, ${columns.error} = $4,
         ${columns.sentAt} = CASE WHEN $3 = 'sent' THEN now() ELSE NULL END
     WHERE id = $1 AND gym_id = $2 AND payment_revision = $5`,
    [billId, gymId, status, error?.slice(0, 500) ?? null, paymentRevision],
  );
}

async function claimDelivery(
  billId: number,
  gymId: number,
  channel: MemberBillDeliveryChannel,
  paymentRevision: number,
): Promise<{ claimed: true } | { claimed: false; status: MemberBillDeliveryStatus }> {
  const columns = deliveryColumns[channel];
  const result = await pool.query(
    `UPDATE member_bill_payment_notices
     SET ${columns.status} = 'sending',
         ${columns.attempts} = ${columns.attempts} + 1,
         ${columns.error} = NULL, updated_at = now()
     WHERE bill_id = $1 AND gym_id = $2 AND payment_revision = $3
       AND ${columns.status} <> 'sent'
       AND (${columns.status} <> 'sending' OR updated_at < now() - interval '5 minutes')
     RETURNING bill_id`,
    [billId, gymId, paymentRevision],
  );
  if (result.rowCount) return { claimed: true };

  const current = await pool.query<{ status: MemberBillDeliveryStatus }>(
    `SELECT ${columns.status} AS status FROM member_bill_payment_notices
      WHERE bill_id = $1 AND gym_id = $2 AND payment_revision = $3`,
    [billId, gymId, paymentRevision],
  );
  return {
    claimed: false,
    status: current.rows[0]?.status ?? "failed",
  };
}

function statusError(error: unknown): { status: MemberBillDeliveryStatus; message: string } {
  const flags = error && typeof error === "object" ? error as { needsSetup?: boolean; skipped?: boolean } : {};
  const message = error instanceof Error ? error.message : "Invoice delivery failed.";
  return {
    status: flags.needsSetup ? "needs_setup" : flags.skipped ? "skipped" : "failed",
    message,
  };
}

export async function sendMemberBillInvoice(
  input: {
    billId: number;
    channel: MemberBillDeliveryChannel;
    scope: GymFilter;
    publicOrigin: string;
    paymentRevision?: number;
    paymentAmountInr?: number;
  },
): Promise<{ status: MemberBillDeliveryStatus; error: string | null }> {
  await ensureMemberBillsTable();
  const bill = await loadMemberBillDetail(input.billId, input.scope);
  if (!bill) throw new Error("Bill not found.");

  const gymId = Number(bill.gymId);
  if (!Number.isSafeInteger(gymId) || gymId < 1) throw new Error("Bill not found.");
  const paymentRevision = input.paymentRevision ?? (Number(bill.paymentRevision) || 0);
  // Manual retries for older bills materialize just their current paid state.
  // New payments are persisted atomically with the bill, so later edits cannot
  // replace a previous payment's unsent receipt.
  if (input.paymentRevision === undefined) {
    await pool.query(
      `INSERT INTO member_bill_payment_notices
        (bill_id, payment_revision, gym_id, snapshot, public_origin,
         email_status, whatsapp_status)
       SELECT b.id, b.payment_revision, b.gym_id, to_jsonb(b), $3,
              b.email_status, b.whatsapp_status
       FROM member_bills b WHERE b.id = $1 AND b.gym_id = $2 AND b.paid_inr > 0
       ON CONFLICT (bill_id, payment_revision) DO NOTHING`,
      [input.billId, gymId, input.publicOrigin],
    );
  }
  const noticeResult = await pool.query<{ snapshot: Record<string, any>; public_origin: string }>(
    `SELECT snapshot, public_origin FROM member_bill_payment_notices
     WHERE bill_id = $1 AND gym_id = $2 AND payment_revision = $3`,
    [input.billId, gymId, paymentRevision],
  );
  const notice = noticeResult.rows[0];
  if (!notice) return { status: "skipped", error: "No payment has been recorded for this bill." };
  const saved = notice.snapshot;
  const paymentAmountInr = Number(saved.last_payment_amount_inr) || Number(saved.paid_inr) || 0;
  const claim = await claimDelivery(input.billId, gymId, input.channel, paymentRevision);
  if (!claim.claimed) {
    const error =
      claim.status === "sent"
        ? "This invoice was already sent on this channel."
        : claim.status === "sending"
          ? "This invoice is already being sent."
          : "The invoice could not be claimed for delivery.";
    return { status: claim.status, error };
  }

  try {
    await ensureBillRecipientProfile({
      gymId, mobile: saved.mobile, name: saved.member_name,
      staffId: saved.created_by_staff_id, partnerId: saved.created_by_partner_id,
    });
    const recipient = await pool.query<{ email: string; whatsapp: boolean; emailDisabled: boolean }>(
      `SELECT profile->>'email' AS email, (profile->>'whatsapp' = 'true') AS whatsapp,
              (profile->>'mail' = 'false') AS "emailDisabled"
       FROM sales_member_profiles WHERE gym_id = $1 AND mobile = $2`,
      [gymId, saved.mobile],
    );
    if (input.channel === "email" && recipient.rows[0]?.emailDisabled === true) {
      await updateDelivery(input.billId, gymId, input.channel, "skipped", "Email notifications are disabled for this member.", paymentRevision);
      return { status: "skipped", error: "Email notifications are disabled for this member." };
    }
    if (input.channel === "whatsapp" && recipient.rows[0]?.whatsapp !== true) {
      await updateDelivery(input.billId, gymId, input.channel, "skipped", "WhatsApp consent is not recorded for this member.", paymentRevision);
      return { status: "skipped", error: "WhatsApp consent is not recorded for this member." };
    }

    if (input.channel === "whatsapp" && paymentAmountInr <= 0) {
      await updateDelivery(input.billId, gymId, input.channel, "skipped", "No payment has been recorded for this bill.", paymentRevision);
      return { status: "skipped", error: "No payment has been recorded for this bill." };
    }
    const invoicePdfData = {
      ...toMemberBillPdfData({
        ...bill,
        email: recipient.rows[0]?.email ?? bill.email,
        memberName: saved.member_name,
        mobile: saved.mobile,
        invoiceDate: saved.invoice_date,
        lines: saved.items,
        payments: saved.payments,
        subtotalInr: saved.subtotal_inr,
        discountInr: saved.discount_inr,
        taxInr: saved.tax_inr,
        roundingInr: saved.rounding_inr,
        totalInr: saved.total_inr,
        paidInr: saved.paid_inr,
        pendingInr: saved.pending_inr,
        discountReason: saved.discount_reason,
        customerNotes: saved.customer_notes_status === "approved" ? saved.customer_notes : "",
      }),
      paymentReceivedInr: paymentAmountInr,
    };
    const pdf = await renderMemberBillInvoicePdf(invoicePdfData);
    if (input.channel === "email") {
      await sendSmtpInvoiceEmail({
        to: recipient.rows[0]?.email ?? "",
        subject: `Iconic Fitness payment receipt and invoice ${input.billId}`,
        text: [
          `Hello ${invoicePdfData.memberName || "Member"},`,
          `Payment received: INR ${paymentAmountInr.toLocaleString("en-IN")}.`,
          `Your Iconic Fitness invoice ${input.billId} is attached.`,
          `Branch: ${bill.branchName || "Iconic Fitness"}`,
          `Total: INR ${invoicePdfData.totalInr.toLocaleString("en-IN")}`,
          `Paid to date: INR ${invoicePdfData.paidInr.toLocaleString("en-IN")}`,
          `Pending: INR ${invoicePdfData.pendingInr.toLocaleString("en-IN")}`,
        ].join("\n"),
        pdf,
        filename: `Invoice-${input.billId}.pdf`,
      });
    } else {
      const phone = normalizeOtpPhone(saved.mobile);
      if (!phone) {
        throw Object.assign(new Error("This member does not have a valid WhatsApp number."), {
          skipped: true,
        });
      }
      const documentUrl = await createInvoiceDocumentUrl(invoicePdfData, notice.public_origin || input.publicOrigin);
      const config = await getMessagingConfig();
      await sendW4uInvoiceDocumentTemplate({
        phone,
        billId: input.billId,
        documentUrl,
        templateName: config.w4uInvoiceTemplateName,
        memberName: invoicePdfData.memberName,
        paymentAmountInr,
        membershipNumber: String(invoicePdfData.billId),
        receiptReference: "PDF attached",
      });
    }
    await updateDelivery(input.billId, gymId, input.channel, "sent", null, paymentRevision);
    return { status: "sent", error: null };
  } catch (error) {
    const result = statusError(error);
    await updateDelivery(input.billId, gymId, input.channel, result.status, result.message, paymentRevision);
    return { status: result.status, error: result.message };
  }
}

async function updateInvoiceUpdateDelivery(
  billId: number,
  gymId: number,
  invoiceRevision: number,
  channel: MemberBillUpdateDeliveryChannel,
  status: MemberBillDeliveryStatus,
  error: string | null,
): Promise<void> {
  const columns = updateDeliveryColumns[channel];
  await pool.query(
    `UPDATE member_bill_update_notices
     SET ${columns.status} = $4, ${columns.error} = $5,
         ${columns.sentAt} = CASE WHEN $4 = 'sent' THEN now() ELSE NULL END,
         updated_at = now()
     WHERE bill_id = $1 AND gym_id = $2 AND invoice_revision = $3`,
    [billId, gymId, invoiceRevision, status, error?.slice(0, 500) ?? null],
  );
}

export async function sendMemberBillUpdateNotice(input: {
  billId: number;
  channel: MemberBillUpdateDeliveryChannel;
  scope: GymFilter;
  publicOrigin: string;
  invoiceRevision: number;
}): Promise<{ status: MemberBillDeliveryStatus; error: string | null }> {
  await ensureMemberBillsTable();
  const scopeWhere = "gymId" in input.scope ? "g.id = $2" : "g.owner_partner_id = $2";
  const scopeValue = "gymId" in input.scope ? input.scope.gymId : input.scope.ownerPartnerId;
  const noticeResult = await pool.query<{
    gymId: number;
    snapshot: Record<string, any>;
    publicOrigin: string;
  }>(
    `SELECT n.gym_id AS "gymId", n.snapshot, n.public_origin AS "publicOrigin"
       FROM member_bill_update_notices n
       JOIN gyms g ON g.id = n.gym_id
      WHERE n.bill_id = $1 AND ${scopeWhere} AND n.invoice_revision = $3`,
    [input.billId, scopeValue, input.invoiceRevision],
  );
  const notice = noticeResult.rows[0];
  if (!notice) return { status: "skipped", error: "No revised invoice notice was recorded." };

  const columns = updateDeliveryColumns[input.channel];
  const claim = await pool.query(
    `UPDATE member_bill_update_notices
        SET ${columns.status} = 'sending',
            ${columns.attempts} = ${columns.attempts} + 1,
            ${columns.error} = NULL, updated_at = now()
      WHERE bill_id = $1 AND gym_id = $2 AND invoice_revision = $3
        AND ${columns.status} <> 'sent'
        AND (${columns.status} <> 'sending' OR updated_at < now() - interval '5 minutes')
      RETURNING bill_id`,
    [input.billId, notice.gymId, input.invoiceRevision],
  );
  if (!claim.rowCount) {
    const current = await pool.query<{ status: MemberBillDeliveryStatus }>(
      `SELECT ${columns.status} AS status FROM member_bill_update_notices
        WHERE bill_id = $1 AND gym_id = $2 AND invoice_revision = $3`,
      [input.billId, notice.gymId, input.invoiceRevision],
    );
    const status = current.rows[0]?.status ?? "failed";
    return {
      status,
      error: status === "sent"
        ? "This revised invoice was already sent on this channel."
        : status === "sending"
          ? "This revised invoice is already being sent."
          : "The revised invoice could not be claimed for delivery.",
    };
  }

  try {
    const saved = notice.snapshot;
    const bill = await loadMemberBillDetail(input.billId, input.scope);
    if (!bill) {
      await updateInvoiceUpdateDelivery(input.billId, notice.gymId, input.invoiceRevision, input.channel, "skipped", "Invoice not found.");
      return { status: "skipped", error: "Invoice not found." };
    }
    const recipient = await pool.query<{
      email: string | null;
      mailDisabled: boolean;
      smsOptIn: boolean;
    }>(
      `SELECT profile->>'email' AS email,
              (profile->>'mail' = 'false') AS "mailDisabled",
              (profile->>'sms' = 'true') AS "smsOptIn"
         FROM sales_member_profiles WHERE gym_id = $1 AND mobile = $2`,
      [notice.gymId, saved.mobile],
    );
    const preferences = recipient.rows[0];

    if (input.channel === "email" && preferences?.mailDisabled) {
      await updateInvoiceUpdateDelivery(input.billId, notice.gymId, input.invoiceRevision, input.channel, "skipped", "Email notifications are disabled for this member.");
      return { status: "skipped", error: "Email notifications are disabled for this member." };
    }
    if (input.channel === "sms" && preferences?.smsOptIn !== true) {
      await updateInvoiceUpdateDelivery(input.billId, notice.gymId, input.invoiceRevision, input.channel, "skipped", "SMS consent is not recorded for this member.");
      return { status: "skipped", error: "SMS consent is not recorded for this member." };
    }

    const invoicePdfData = {
      ...toMemberBillPdfData({
        ...bill,
        memberName: saved.member_name,
        mobile: saved.mobile,
        billType: saved.bill_type,
        invoiceDate: saved.invoice_date,
        salesRep: saved.sales_rep,
        lines: saved.items,
        payments: saved.payments,
        subtotalInr: saved.subtotal_inr,
        discountInr: saved.discount_inr,
        taxInr: saved.tax_inr,
        roundingInr: saved.rounding_inr,
        totalInr: saved.total_inr,
        paidInr: saved.paid_inr,
        pendingInr: saved.pending_inr,
        discountReason: saved.discount_reason,
        customerNotes: saved.customer_notes_status === "approved" ? saved.customer_notes : "",
      }),
      paymentReceivedInr: Number(saved.paid_inr) || 0,
    };

    if (input.channel === "email") {
      const pdf = await renderMemberBillInvoicePdf(invoicePdfData);
      await sendSmtpInvoiceEmail({
        to: preferences?.email ?? bill.email,
        subject: `Updated Iconic Fitness invoice ${input.billId}`,
        text: [
          `Hello ${invoicePdfData.memberName || "Member"},`,
          "Your invoice was updated. The revised invoice is attached.",
          `Branch: ${bill.branchName || "Iconic Fitness"}`,
          `Total: INR ${invoicePdfData.totalInr.toLocaleString("en-IN")}`,
          `Paid to date: INR ${invoicePdfData.paidInr.toLocaleString("en-IN")}`,
          `Pending: INR ${invoicePdfData.pendingInr.toLocaleString("en-IN")}`,
        ].join("\n"),
        pdf,
        filename: `Invoice-${input.billId}-updated.pdf`,
      });
    } else {
      const result = await sendInvoiceUpdateSms({
        name: invoicePdfData.memberName,
        phone: saved.mobile,
        billId: input.billId,
        totalInr: invoicePdfData.totalInr,
        paidInr: invoicePdfData.paidInr,
        pendingInr: invoicePdfData.pendingInr,
        branchName: bill.branchName,
      });
      if (!result.attempted) {
        const status = "needs_setup";
        await updateInvoiceUpdateDelivery(input.billId, notice.gymId, input.invoiceRevision, input.channel, status, result.reason);
        return { status, error: result.reason };
      }
      if (!result.ok) throw new Error(result.error);
    }

    await updateInvoiceUpdateDelivery(input.billId, notice.gymId, input.invoiceRevision, input.channel, "sent", null);
    return { status: "sent", error: null };
  } catch (error) {
    const result = statusError(error);
    await updateInvoiceUpdateDelivery(input.billId, notice.gymId, input.invoiceRevision, input.channel, result.status, result.message);
    return { status: result.status, error: result.message };
  }
}

let scheduler: NodeJS.Timeout | null = null;

export function startMemberBillPaymentNoticeScheduler(): void {
  if (scheduler) return;
  const run = async () => {
    try {
      await ensureMemberBillsTable();
      const { rows } = await pool.query<{
        bill_id: number; gym_id: number; payment_revision: number; public_origin: string;
      }>(`SELECT bill_id, gym_id, payment_revision, public_origin
          FROM member_bill_payment_notices
          WHERE (
            (email_status IN ('pending', 'failed', 'sending') AND email_attempts < 3)
            OR (whatsapp_status IN ('pending', 'failed', 'sending') AND whatsapp_attempts < 3)
          ) AND updated_at < now() - interval '5 minutes'
          ORDER BY updated_at LIMIT 20`);
      for (const row of rows) {
        // Each channel claim is atomic, including requests from manual retries.
        for (const channel of ["email", "whatsapp"] as const) {
          const column = deliveryColumns[channel];
          const eligible = await pool.query(
            `SELECT 1 FROM member_bill_payment_notices
             WHERE bill_id = $1 AND payment_revision = $2
               AND ${column.status} IN ('pending', 'failed', 'sending')
               AND ${column.attempts} < 3`,
            [row.bill_id, row.payment_revision],
          );
          if (!eligible.rowCount) continue;
          await sendMemberBillInvoice({
            billId: row.bill_id, channel, scope: { gymId: row.gym_id },
            publicOrigin: row.public_origin, paymentRevision: row.payment_revision,
          });
        }
      }
      const { rows: updatedInvoices } = await pool.query<{
        bill_id: number;
        gym_id: number;
        invoice_revision: number;
        public_origin: string;
      }>(`SELECT bill_id, gym_id, invoice_revision, public_origin
          FROM member_bill_update_notices
          WHERE (
            (email_status IN ('pending', 'failed', 'sending') AND email_attempts < 3)
            OR (sms_status IN ('pending', 'failed', 'sending') AND sms_attempts < 3)
          ) AND updated_at < now() - interval '5 minutes'
          ORDER BY updated_at LIMIT 20`);
      for (const row of updatedInvoices) {
        for (const channel of ["email", "sms"] as const) {
          const column = updateDeliveryColumns[channel];
          const eligible = await pool.query(
            `SELECT 1 FROM member_bill_update_notices
             WHERE bill_id = $1 AND invoice_revision = $2
               AND ${column.status} IN ('pending', 'failed', 'sending')
               AND ${column.attempts} < 3`,
            [row.bill_id, row.invoice_revision],
          );
          if (!eligible.rowCount) continue;
          await sendMemberBillUpdateNotice({
            billId: row.bill_id,
            channel,
            scope: { gymId: row.gym_id },
            publicOrigin: row.public_origin,
            invoiceRevision: row.invoice_revision,
          });
        }
      }
    } catch (error) {
      logger.warn({ err: error }, "Member payment notice scheduler failed");
    }
  };
  scheduler = setInterval(() => void run(), 60_000);
  scheduler.unref();
}
