import { ReplitConnectors } from "@replit/connectors-sdk";
import { and, eq, sql } from "drizzle-orm";
import { db, manualInvoicesTable, type ManualInvoice } from "@workspace/db";
import { getMessagingConfig, sendInvoiceWhatsapp } from "./messaging";
import { calculateManualInvoiceTotals } from "./manualInvoiceMath";
import { BILLING_COMPANY_NAME, BILLING_GSTIN } from "./billingIdentity";

export { calculateManualInvoiceTotals };

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function money(value: number): string {
  return `₹${Math.round(value).toLocaleString("en-IN")}`;
}

function dateLabel(value: Date | string | null): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

const COMPANY_ADDRESS =
  "No./Flat No. 43, 1st Block, Koramangala, Bengaluru Urban, Karnataka 560034, India";
const COMPANY_EMAIL = "iconicfitnessindia@gmail.com";
const COMPANY_PHONE = "070262 76888";
const COMPANY_LOGO =
  "https://iconicfitnessindia.com/media/iconic-fitness-logo-transparent.png";

function invoiceEmail(invoice: ManualInvoice) {
  const rows = invoice.items
    .map((item) => `<tr>
      <td style="padding:10px 0;border-bottom:1px solid #eee">${escapeHtml(item.description)}</td>
      <td style="padding:10px 0;border-bottom:1px solid #eee;text-align:center">${item.qty}</td>
      <td style="padding:10px 0;border-bottom:1px solid #eee;text-align:right">${money(item.unitPriceInr)}</td>
      <td style="padding:10px 0;border-bottom:1px solid #eee;text-align:right">${money(item.qty * item.unitPriceInr)}</td>
    </tr>`)
    .join("");
  const paymentMessage =
    invoice.paymentStatus === "paid"
      ? `Payment confirmed${invoice.paidAt ? ` on ${dateLabel(invoice.paidAt)}` : ""}.`
      : "Payment has not yet been recorded.";
  const totals = [
    `<tr><td>Subtotal</td><td style="text-align:right">${money(invoice.subtotalInr)}</td></tr>`,
    ...(invoice.cgstInr > 0
      ? [`<tr><td>CGST (${invoice.cgstRate}%)</td><td style="text-align:right">${money(invoice.cgstInr)}</td></tr>`]
      : []),
    ...(invoice.sgstInr > 0
      ? [`<tr><td>SGST (${invoice.sgstRate}%)</td><td style="text-align:right">${money(invoice.sgstInr)}</td></tr>`]
      : []),
    ...(invoice.shippingInr > 0
      ? [`<tr><td>Shipping</td><td style="text-align:right">${money(invoice.shippingInr)}</td></tr>`]
      : []),
    ...(invoice.discountInr > 0
      ? [`<tr><td>Discount</td><td style="text-align:right">−${money(invoice.discountInr)}</td></tr>`]
      : []),
  ].join("");
  const address = escapeHtml(invoice.billingAddress || "—");
  const customer = escapeHtml(invoice.customerName);
  const subject = `Iconic Fitness invoice ${invoice.invoiceNumber}`;
  return {
    subject,
    text: [
      `Hello ${invoice.customerName},`,
      paymentMessage,
      `Invoice: ${invoice.invoiceNumber}`,
      `Issued: ${dateLabel(invoice.createdAt)}`,
      `Seller: ${BILLING_COMPANY_NAME}`,
      `Seller address: ${COMPANY_ADDRESS}`,
      `GSTIN: ${BILLING_GSTIN}`,
      `Seller contact: ${COMPANY_EMAIL} · ${COMPANY_PHONE}`,
      ...invoice.items.map(
        (item) =>
          `${item.description} × ${item.qty}: ${money(item.qty * item.unitPriceInr)}`,
      ),
      `Total: ${money(invoice.totalInr)}`,
      `Payment method: ${invoice.paymentMethod}`,
      "This is not an official GST tax invoice.",
    ].join("\n"),
    html: `<!doctype html><html lang="en"><body style="margin:0;background:#f5f6f3;font-family:Arial,sans-serif;color:#20241e;padding:24px">
<main style="max-width:680px;margin:0 auto;background:#fff;border:1px solid #e5e7e1;border-radius:12px;padding:28px">
<header style="padding-bottom:16px;border-bottom:2px solid #82c91e">
  <img src="${COMPANY_LOGO}" alt="Iconic Fitness logo" width="178" style="display:block;width:178px;height:auto;max-height:48px;object-fit:contain;object-position:left center;margin-bottom:8px">
  <strong style="font-size:15px;color:#1e3212">${BILLING_COMPANY_NAME}</strong>
  <div style="font-size:12px;line-height:1.6;color:#465047;margin-top:3px">${COMPANY_ADDRESS}</div>
  <div style="font-size:12px;line-height:1.6;color:#465047"><strong>GSTIN:</strong> ${BILLING_GSTIN}</div>
  <div style="font-size:12px;line-height:1.6;color:#465047">${COMPANY_EMAIL} · ${COMPANY_PHONE}</div>
</header>
<h1 style="font-size:22px;margin:18px 0 8px">Invoice</h1>
<p style="font-size:14px;line-height:1.6">${paymentMessage}</p>
<p style="font-size:13px;color:#626b62">Invoice <strong>${escapeHtml(invoice.invoiceNumber)}</strong> · Issued ${dateLabel(invoice.createdAt)}</p>
<div style="margin:22px 0"><strong>Billed to</strong><br>${customer}<br>${escapeHtml(invoice.customerEmail || "—")}<br>${escapeHtml(invoice.customerPhone || "—")}<br>${address}</div>
<table style="width:100%;border-collapse:collapse;font-size:14px"><thead><tr><th style="text-align:left">Item</th><th>Qty</th><th style="text-align:right">Unit price</th><th style="text-align:right">Amount</th></tr></thead><tbody>${rows}</tbody></table>
<table style="width:100%;max-width:340px;margin:18px 0 0 auto;font-size:14px;line-height:2">${totals}<tr><td style="border-top:2px solid #263621;padding-top:10px"><strong>Total</strong></td><td style="border-top:2px solid #263621;padding-top:10px;text-align:right"><strong>${money(invoice.totalInr)}</strong></td></tr></table>
<p style="font-size:12px;color:#626b62;margin-top:20px">Payment method: ${escapeHtml(invoice.paymentMethod)}${invoice.paymentReference ? ` · Reference: ${escapeHtml(invoice.paymentReference)}` : ""}</p>
<p style="font-size:11px;color:#778078;border-top:1px solid #e7ebe7;padding-top:14px;margin-top:24px">This billing document is not an official GST tax invoice.</p>
</main></body></html>`,
  };
}

async function loadInvoice(id: number): Promise<ManualInvoice | undefined> {
  const [invoice] = await db
    .select()
    .from(manualInvoicesTable)
    .where(eq(manualInvoicesTable.id, id))
    .limit(1);
  return invoice;
}

export async function deliverManualInvoiceChannel(
  id: number,
  channel: "email" | "whatsapp",
): Promise<void> {
  const invoice = await loadInvoice(id);
  if (!invoice) throw new Error("Invoice not found.");

  const statusColumn =
    channel === "email"
      ? manualInvoicesTable.emailStatus
      : manualInvoicesTable.whatsappStatus;
  const attemptColumn =
    channel === "email"
      ? manualInvoicesTable.emailAttempts
      : manualInvoicesTable.whatsappAttempts;
  const claimQuery =
    channel === "email"
      ? db
          .update(manualInvoicesTable)
          .set({
            emailStatus: "sending",
            emailError: null,
            emailAttempts: sql`${attemptColumn} + 1`,
          })
          .where(
            and(
              eq(manualInvoicesTable.id, id),
              sql`${statusColumn} NOT IN ('sent', 'sending')`,
            ),
          )
          .returning()
      : db
          .update(manualInvoicesTable)
          .set({
            whatsappStatus: "sending",
            whatsappError: null,
            whatsappAttempts: sql`${attemptColumn} + 1`,
          })
          .where(
            and(
              eq(manualInvoicesTable.id, id),
              sql`${statusColumn} NOT IN ('sent', 'sending')`,
            ),
          )
          .returning();
  const [claimed] = await claimQuery;
  if (!claimed) {
    throw new Error("This channel is already sent or currently being sent.");
  }

  if (channel === "email") {
    try {
      const config = await getMessagingConfig();
      const from = config.billingEmailFrom.trim();
      if (!from) {
        await db
          .update(manualInvoicesTable)
          .set({
            emailStatus: "needs_setup",
            emailError: "Set a verified Resend sender in Messaging settings.",
          })
          .where(eq(manualInvoicesTable.id, id));
        return;
      }
      const connectors = new ReplitConnectors();
      const message = invoiceEmail(claimed);
      const response = await connectors.proxy("resend", "/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `iconic-manual-invoice-${id}-email-${claimed.emailAttempts}`,
        },
        body: JSON.stringify({
          from,
          to: claimed.customerEmail,
          subject: message.subject,
          html: message.html,
          text: message.text,
        }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        message?: unknown;
        error?: { message?: unknown };
      };
      if (!response.ok) {
        const error =
          typeof result.message === "string"
            ? result.message
            : typeof result.error?.message === "string"
              ? result.error.message
              : `Resend returned HTTP ${response.status}`;
        throw new Error(error);
      }
      await db
        .update(manualInvoicesTable)
        .set({
          emailStatus: "sent",
          emailError: null,
          emailSentAt: new Date(),
        })
        .where(eq(manualInvoicesTable.id, id));
    } catch (error) {
      await db
        .update(manualInvoicesTable)
        .set({
          emailStatus: "failed",
          emailError: error instanceof Error ? error.message : "Email delivery failed.",
        })
        .where(eq(manualInvoicesTable.id, id));
    }
    return;
  }

  if (!claimed.whatsappConsent || claimed.paymentStatus !== "paid") {
    await db
      .update(manualInvoicesTable)
      .set({
        whatsappStatus: "failed",
        whatsappError: "WhatsApp delivery requires recorded consent and a paid invoice.",
      })
      .where(eq(manualInvoicesTable.id, id));
    return;
  }
  try {
    const outcome = await sendInvoiceWhatsapp({
      name: claimed.customerName,
      phone: claimed.customerPhone,
      billId: claimed.invoiceNumber,
      amountInr: claimed.totalInr,
      branchName: "Iconic Fitness",
    });
    if (!outcome.attempted) {
      await db
        .update(manualInvoicesTable)
        .set({ whatsappStatus: "needs_setup", whatsappError: outcome.reason })
        .where(eq(manualInvoicesTable.id, id));
      return;
    }
    await db
      .update(manualInvoicesTable)
      .set(
        outcome.ok
          ? {
              whatsappStatus: "sent",
              whatsappError: null,
              whatsappSentAt: new Date(),
            }
          : { whatsappStatus: "failed", whatsappError: outcome.error },
      )
      .where(eq(manualInvoicesTable.id, id));
  } catch (error) {
    await db
      .update(manualInvoicesTable)
      .set({
        whatsappStatus: "failed",
        whatsappError:
          error instanceof Error ? error.message : "WhatsApp delivery failed.",
      })
      .where(eq(manualInvoicesTable.id, id));
  }
}

export { invoiceEmail as renderManualInvoiceEmail };
