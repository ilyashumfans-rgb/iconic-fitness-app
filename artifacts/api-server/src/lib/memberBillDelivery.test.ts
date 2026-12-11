import assert from "node:assert/strict";
import test from "node:test";
import {
  buildW4uInvoiceTemplatePayload,
  sendW4uInvoiceDocumentTemplate,
} from "./invoiceDeliveryChannels";
import {
  createInvoiceDocumentToken,
  verifyInvoiceDocumentToken,
} from "./invoiceDocument";
import { renderMemberBillInvoicePdf } from "./memberBillInvoicePdf";

test("W4U invoice template carries a named PDF document and ordered body values", () => {
  const payload = buildW4uInvoiceTemplatePayload({
    phone: "919876543210",
    templateName: "payment_receipt_for_members",
    documentUrl: "https://example.test/api/member-bills/invoice-document?token=signed",
    billId: 41,
    memberName: "Asha Member",
    paymentAmountInr: 12_500,
    membershipNumber: "MEM-41",
    receiptReference: "PDF attached",
  });

  assert.equal(payload.template_name, "payment_receipt_for_members");
  assert.equal(payload.components.length, 2);
  assert.deepEqual(payload.components[0], {
    type: "header",
    parameters: [{
      type: "document",
      document: {
        link: "https://example.test/api/member-bills/invoice-document?token=signed",
        filename: "Invoice-41.pdf",
      },
    }],
  });
  assert.deepEqual(payload.components[1], {
    type: "body",
    parameters: [
      { type: "text", text: "Asha Member" },
      { type: "text", text: "12,500" },
      { type: "text", text: "MEM-41" },
      { type: "text", text: "PDF attached" },
    ],
  });
});

test("the text-only W4U template is refused for invoice attachments", async () => {
  await assert.rejects(
    sendW4uInvoiceDocumentTemplate({
      phone: "919876543210",
      templateName: "payment_received_only",
      documentUrl: "https://example.test/invoice.pdf",
      billId: 41,
      memberName: "Asha Member",
      paymentAmountInr: 12_500,
      membershipNumber: "MEM-41",
      receiptReference: "PDF attached",
    }),
    (error: unknown) =>
      error instanceof Error &&
      "needsSetup" in error &&
      error.message.includes("document header"),
  );
});

test("W4U invoice sends use the same authenticated template endpoint as OTP", async () => {
  const previousKey = process.env.W4U_API_KEY;
  const previousSecret = process.env.W4U_API_SECRET;
  const previousDryRun = process.env.INVOICE_DELIVERY_DRY_RUN;
  process.env.W4U_API_KEY = "mock-api-key";
  process.env.W4U_API_SECRET = "mock-api-secret";
  delete process.env.INVOICE_DELIVERY_DRY_RUN;
  let requestUrl = "";
  let requestInit: RequestInit | undefined;
  try {
    await sendW4uInvoiceDocumentTemplate({
      phone: "919876543210",
      templateName: "payment_receipt_for_members",
      documentUrl: "https://example.test/invoice.pdf?token=signed",
      billId: "ICF-41",
      memberName: "Asha Member",
      paymentAmountInr: 12_500,
      membershipNumber: "MEM-41",
      receiptReference: "PDF attached",
    }, async (input, init) => {
      requestUrl = String(input);
      requestInit = init;
      return new Response(JSON.stringify({ success: true, wa_message_id: "mock-message-id" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
  } finally {
    if (previousKey === undefined) delete process.env.W4U_API_KEY;
    else process.env.W4U_API_KEY = previousKey;
    if (previousSecret === undefined) delete process.env.W4U_API_SECRET;
    else process.env.W4U_API_SECRET = previousSecret;
    if (previousDryRun === undefined) delete process.env.INVOICE_DELIVERY_DRY_RUN;
    else process.env.INVOICE_DELIVERY_DRY_RUN = previousDryRun;
  }
  assert.equal(requestUrl, "https://iconicfitnesshsr.w4u.in/api/wapi/v1?resource=send/template");
  const headers = requestInit?.headers as Record<string, string>;
  assert.equal(headers["X-Api-Key"], "mock-api-key");
  assert.equal(headers["X-Api-Secret"], "mock-api-secret");
  assert.equal(headers["User-Agent"], "IconicFitness/1.0");
  const payload = JSON.parse(String(requestInit?.body));
  assert.equal(payload.template_name, "payment_receipt_for_members");
  assert.equal(payload.components[0].parameters[0].type, "document");
  assert.deepEqual(payload.components[1].parameters.map((item: { text: string }) => item.text), [
    "Asha Member",
    "12,500",
    "MEM-41",
    "PDF attached",
  ]);
});

test("invoice document links are signed and expire", () => {
  const previous = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = "member-bill-document-test-secret";
  try {
    const snapshotId = "00000000-0000-4000-8000-000000000001";
    const token = createInvoiceDocumentToken(snapshotId, 1_801_000);
    assert.equal(verifyInvoiceDocumentToken(token, 1_001), snapshotId);
    assert.equal(verifyInvoiceDocumentToken(`${token}x`, 1_001), null);
    assert.equal(verifyInvoiceDocumentToken(token, 1_801_001), null);
  } finally {
    if (previous === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previous;
  }
});

test("member bill PDF output is a non-empty PDF document", async () => {
  const pdf = await renderMemberBillInvoicePdf({
    billId: 41,
    invoiceDate: "2026-12-01",
    branchName: "Iconic Koramangala",
    branchAddress: "Bengaluru",
    memberName: "Asha Member",
    mobile: "9876543210",
    email: "asha@example.test",
    lines: [{
      description: "Annual membership",
      serviceName: "Gym",
      duration: "12 months",
      startDate: "2026-12-01",
      expiryDate: "2027-11-30",
      quantity: 1,
      feeInr: 12_500,
      discountInr: 500,
      taxRate: 5,
      taxInr: 571.43,
      totalInr: 12_000,
    }],
    subtotalInr: 11_428.57,
    discountInr: 500,
    taxInr: 571.43,
    roundingInr: 0,
    totalInr: 12_000,
    paidInr: 12_000,
    pendingInr: 0,
    payments: [{ mode: "UPI", amountInr: 12_000 }],
    discountReason: "Launch offer",
    customerNotes: "Welcome",
  });

  assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
  assert.ok(pdf.length > 1000);
});
