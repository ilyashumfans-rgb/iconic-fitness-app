import nodemailer from "nodemailer";
import { normalizeOtpPhone } from "./whatsappOtp";

function assertLiveDeliveryEnabled(): void {
  if (process.env.INVOICE_DELIVERY_DRY_RUN === "true") {
    throw Object.assign(new Error("Live invoice delivery is disabled in this environment."), {
      needsSetup: true,
    });
  }
}

export function buildW4uInvoiceTemplatePayload(input: {
  phone: string;
  templateName: string;
  documentUrl: string;
  billId: number | string;
  memberName: string;
  paymentAmountInr: number;
  membershipNumber: string;
  receiptReference: string;
}) {
  const fileId = String(input.billId).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80);
  return {
    to: input.phone,
    template_name: input.templateName,
    language: "en_US",
    components: [
      {
        type: "header",
        parameters: [
          {
            type: "document",
            document: {
              link: input.documentUrl,
              filename: `Invoice-${fileId}.pdf`,
            },
          },
        ],
      },
      {
        type: "body",
        parameters: [
          { type: "text", text: input.memberName.trim() || "Member" },
          { type: "text", text: Math.round(input.paymentAmountInr).toLocaleString("en-IN") },
          { type: "text", text: input.membershipNumber },
          { type: "text", text: input.receiptReference },
        ],
      },
    ],
  };
}

function smtpFailureMessage(error: unknown): string {
  const code =
    error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code
      : "";
  return code
    ? `SMTP could not send the invoice (${code}). Check the server and account settings.`
    : "SMTP could not send the invoice. Check the server and account settings.";
}

export async function sendSmtpInvoiceEmail(input: {
  to: string;
  subject: string;
  text: string;
  html?: string;
  pdf: Buffer;
  filename: string;
}): Promise<void> {
  assertLiveDeliveryEnabled();
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT);
  const user = process.env.SMTP_USER?.trim();
  const password = process.env.SMTP_PASSWORD;
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !user || !password) {
    throw Object.assign(new Error("SMTP is not configured."), { needsSetup: true });
  }
  if (!input.to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.to.trim())) {
    throw Object.assign(new Error("No valid email address is saved for this member."), {
      skipped: true,
    });
  }
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass: password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
    tls: { minVersion: "TLSv1.2" },
  });
  try {
    await transporter.sendMail({
      from: user,
      to: input.to.trim(),
      subject: input.subject,
      text: input.text,
      ...(input.html ? { html: input.html } : {}),
      attachments: [{
        filename: input.filename,
        content: input.pdf,
        contentType: "application/pdf",
      }],
    });
  } catch (error) {
    throw Object.assign(new Error(smtpFailureMessage(error)), { cause: error });
  } finally {
    transporter.close();
  }
}

export async function sendW4uInvoiceDocumentTemplate(input: {
  phone: string;
  templateName: string;
  documentUrl: string;
  billId: number | string;
  memberName: string;
  paymentAmountInr: number;
  membershipNumber: string;
  receiptReference: string;
}, fetchImpl: typeof fetch = fetch): Promise<void> {
  const templateName = input.templateName.trim();
  if (templateName.toLowerCase() === "payment_received_only") {
    throw Object.assign(
      new Error("The configured W4U template has no document header. Choose an approved document-header template."),
      { needsSetup: true },
    );
  }
  assertLiveDeliveryEnabled();
  const apiKey = process.env.W4U_API_KEY;
  const apiSecret = process.env.W4U_API_SECRET;
  if (!apiKey || !apiSecret || !templateName) {
    throw Object.assign(new Error("W4U invoice messaging is not configured."), {
      needsSetup: true,
    });
  }
  const phone = normalizeOtpPhone(input.phone);
  if (!phone) {
    throw Object.assign(new Error("This member does not have a valid WhatsApp number."), {
      skipped: true,
    });
  }
  let response: Response;
  try {
    response = await fetchImpl("https://iconicfitnesshsr.w4u.in/api/wapi/v1?resource=send/template", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": apiKey,
        "X-Api-Secret": apiSecret,
        "User-Agent": "IconicFitness/1.0",
      },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify(
        buildW4uInvoiceTemplatePayload({
          phone,
          templateName,
          documentUrl: input.documentUrl,
          billId: input.billId,
          memberName: input.memberName,
          paymentAmountInr: input.paymentAmountInr,
          membershipNumber: input.membershipNumber,
          receiptReference: input.receiptReference,
        }),
      ),
    });
  } catch {
    throw new Error("W4U could not be reached to send the invoice.");
  }
  const body = (await response.json().catch(() => ({}))) as {
    success?: boolean;
    message_id?: unknown;
    wa_message_id?: unknown;
    delivery_status?: string;
  };
  if (
    !response.ok ||
    body.success !== true ||
    (!body.message_id && !body.wa_message_id) ||
    ["failed", "undelivered"].includes(body.delivery_status ?? "")
  ) {
    throw new Error("W4U did not accept the invoice document message.");
  }
}
