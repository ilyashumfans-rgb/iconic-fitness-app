import assert from "node:assert/strict";
import test from "node:test";
import {
  matchSalesInvoice,
  parseSalesInvoiceSnapshot,
  renderSalesInvoiceEmail,
  salesInvoicePdfData,
  type SalesInvoiceBooking,
} from "./salesInvoiceDelivery";

const booking: SalesInvoiceBooking = {
  id: 81,
  branchId: 7,
  memberName: "Asha Member",
  mobile: "9000012345",
  gymName: "Iconic Koramangala",
  packageName: "Annual Membership",
  serviceName: "Gym",
  startDate: "2026-11-24",
  paidAt: new Date("2026-11-24T10:00:00.000Z"),
};

test("Sales invoice matching requires the same branch, plan, start date, and bill id", () => {
  const correct = {
    branchId: 7,
    branchName: "Iconic Koramangala",
    serviceName: "Gym",
    planName: "Annual Membership",
    status: "active" as const,
    startDate: "2026-11-24",
    expiryDate: "2027-11-23",
    billId: "BILL-81",
    invoiceDate: "2026-11-24",
    amountInr: 12_000,
    discountInr: 500,
  };
  const mismatched = [
    { ...correct, branchId: 8, billId: "WRONG-BRANCH" },
    { ...correct, startDate: "2026-11-25", billId: "WRONG-DATE" },
    { ...correct, billId: "" },
  ];

  assert.equal(matchSalesInvoice(booking, mismatched), null);
  assert.deepEqual(matchSalesInvoice(booking, [...mismatched, correct]), correct);
});

test("invoice email renders a readable receipt and escapes member-controlled values", () => {
  const invoice = {
    billId: "BILL-81",
    planName: "Annual <Membership>",
    serviceName: "Gym",
    branchName: "Iconic & Koramangala",
    status: "active",
    invoiceDate: "2026-11-24",
    startDate: "2026-11-24",
    expiryDate: "2027-11-23",
    amountInr: 12_000,
    discountInr: 500,
    memberName: "<Asha>",
    memberMobile: "9000012345",
  };
  const message = renderSalesInvoiceEmail(invoice);

  assert.match(message.subject, /BILL-81/);
  assert.match(message.html, /&lt;Asha&gt;/);
  assert.match(message.html, /Iconic &amp; Koramangala/);
  assert.match(message.html, /Annual &lt;Membership&gt;/);
  assert.match(message.html, /₹12,000/);
  assert.match(message.html, /₹500/);
  assert.match(message.text, /Bill number: BILL-81/);
  const pdfData = salesInvoicePdfData(invoice);
  assert.equal(pdfData.totalInr, 12_000);
  assert.equal(pdfData.paymentReceivedInr, 12_000);
  assert.equal(pdfData.payments[0]?.amountInr, 12_000);
});

test("saved online invoice snapshots are validated before creating a document link", () => {
  const invoice = {
    billId: "BILL-81",
    planName: "Annual Membership",
    serviceName: "Gym",
    branchName: "Iconic Koramangala",
    status: "active",
    invoiceDate: "2026-11-24",
    startDate: "2026-11-24",
    expiryDate: "2027-11-23",
    amountInr: 12_000,
    discountInr: 500,
    memberName: "Asha Member",
    memberMobile: "9000012345",
  };

  assert.deepEqual(parseSalesInvoiceSnapshot(invoice), invoice);
  assert.deepEqual(parseSalesInvoiceSnapshot(JSON.stringify(invoice)), invoice);
  assert.equal(parseSalesInvoiceSnapshot({ ...invoice, amountInr: "12000" }), null);
  assert.equal(parseSalesInvoiceSnapshot("{not json"), null);
});
