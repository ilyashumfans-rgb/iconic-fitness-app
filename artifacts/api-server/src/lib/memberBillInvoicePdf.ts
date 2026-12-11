import PDFDocument from "pdfkit";
import path from "node:path";
import { existsSync } from "node:fs";
import { INVOICE_TERMS } from "./invoiceTerms";
import { BILLING_COMPANY_NAME, BILLING_GSTIN } from "./billingIdentity";

export type InvoicePdfData = {
  billId: number | string;
  invoiceDate: string;
  branchName: string;
  branchAddress: string;
  memberName: string;
  mobile: string;
  email?: string;
  billType?: string;
  createdAt?: string;
  createdBy?: string;
  salesRep?: string;
  lines: Array<{
    description: string;
    serviceName: string;
    duration: string;
    startDate: string;
    expiryDate: string;
    quantity: number;
    feeInr: number;
    discountInr: number;
    taxRate: number;
    taxInr: number;
    totalInr: number;
  }>;
  subtotalInr: number;
  discountInr: number;
  taxInr: number;
  roundingInr: number;
  totalInr: number;
  paidInr: number;
  pendingInr: number;
  paymentReceivedInr?: number;
  payments: Array<{ mode: string; amountInr: number }>;
  discountReason: string;
  customerNotes: string;
};

export type MemberBillPdfData = InvoicePdfData;

const money = (value: number) =>
  `₹ ${Number(value || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const dateLabel = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value.split("-").reverse().join("-")
    : "—";

export async function renderInvoicePdf(
  bill: InvoicePdfData,
): Promise<Buffer> {
  return renderSampleStyleInvoice(bill);
}

async function renderSampleStyleInvoice(bill: InvoicePdfData): Promise<Buffer> {
  const assets = [
    path.resolve(process.cwd(), "assets/invoice"),
    path.resolve(process.cwd(), "artifacts/api-server/assets/invoice"),
  ].find(dir => existsSync(path.join(dir, "DejaVuSans.ttf")));
  if (!assets) throw new Error("Invoice layout assets are missing.");
  const doc = new PDFDocument({ size: "A4", margin: 36, info: { Title: `Invoice #${bill.billId}` } });
  doc.registerFont("Body", path.join(assets, "DejaVuSans.ttf"));
  doc.registerFont("Bold", path.join(assets, "DejaVuSans-Bold.ttf"));
  const chunks: Buffer[] = [];
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const L = 36, R = doc.page.width - 36, W = R - L;
  const orange = "#ff6933", muted = "#6b7280", ink = "#111111", lineColor = "#e7e9ed";
  const text = (value: string, x: number, y: number, width: number, size = 8, bold = false, color = ink, align: "left" | "right" | "center" = "left") => {
    doc.font(bold ? "Bold" : "Body").fontSize(size).fillColor(color).text(value, x, y, { width, align, lineGap: 3 });
  };
  const rule = (y: number, x = L, width = W, color = lineColor) => {
    doc.moveTo(x, y).lineTo(x + width, y).strokeColor(color).lineWidth(.6).stroke();
  };
  const label = (value: string, x: number, y: number, width: number) => text(value.toUpperCase(), x, y, width, 6.5, true, orange);
  const box = (x: number, y: number, width: number, height: number) => doc.roundedRect(x, y, width, height, 5).strokeColor(lineColor).lineWidth(.7).stroke();
  doc.rect(6, 6, (doc.page.width - 12) * .7, 4).fill(ink);
  doc.rect(6 + (doc.page.width - 12) * .7, 6, (doc.page.width - 12) * .3, 4).fill(orange);
  doc.image(path.join(assets, "logo.png"), L, 40, { width: 36, height: 36 });
  doc.font("Times-Roman").fontSize(26).fillColor(ink).text("I N V O I C E", 150, 40, { width: 295, align: "center" });
  doc.rect(280, 75, 36, 1.5).fill(orange);
  text("INVOICE NO", R - 110, 30, 110, 7, false, muted, "right");
  text(`#${bill.billId}`, R - 130, 45, 130, 12, true, ink, "right");
  const status = bill.pendingInr <= 0 && bill.paidInr > 0 ? "PAID" : bill.paidInr > 0 ? "PART PAID" : "UNPAID";
  const statusColor = status === "PAID" ? "#15803d" : "#b45309";
  doc.roundedRect(R - 66, 70, 66, 18, 9).fillAndStroke(status === "PAID" ? "#f0fdf4" : "#fffbeb", status === "PAID" ? "#bbf7d0" : "#fde68a");
  text(status, R - 66, 74, 66, 6.8, true, statusColor, "center");
  rule(103, 6, doc.page.width - 12);
  const partyY = 126, col1 = 190, col2 = 167;
  doc.font("Body").fontSize(8);
  const addressHeight = doc.heightOfString(bill.branchAddress, { width: col1 - 28, lineGap: 3 });
  const partyH = Math.max(146, addressHeight + 91);
  box(L, partyY, W, partyH);
  doc.moveTo(L + col1, partyY).lineTo(L + col1, partyY + partyH).strokeColor(lineColor).stroke();
  doc.moveTo(L + col1 + col2, partyY).lineTo(L + col1 + col2, partyY + partyH).stroke();
  label("From", L + 14, partyY + 15, col1 - 28);
  text(BILLING_COMPANY_NAME, L + 14, partyY + 33, col1 - 28, 8.5, true);
  text(bill.branchName || "Iconic Fitness", L + 14, partyY + 48, col1 - 28, 7.5, true, muted);
  text(bill.branchAddress, L + 14, partyY + 61, col1 - 28, 8, false, muted);
  text(`GSTIN  ${BILLING_GSTIN}`, L + 14, partyY + partyH - 22, col1 - 28, 7, false, muted);
  const bx = L + col1 + 14;
  label("Bill to", bx, partyY + 15, col2 - 28);
  text(bill.memberName || "Member", bx, partyY + 33, col2 - 28, 10, true);
  text([bill.mobile, bill.email, "", "Place of Supply: Karnataka · State Code: 29"].filter(v => v !== undefined).join("\n"), bx, partyY + 51, col2 - 28, 8, false, muted);
  const dx = L + col1 + col2 + 14, dw = R - dx - 12;
  label("Details", dx, partyY + 15, dw);
  const stamp = bill.createdAt && !Number.isNaN(Date.parse(bill.createdAt))
    ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "short", timeStyle: "short" }).format(new Date(bill.createdAt)) : dateLabel(bill.invoiceDate);
  text(`Invoice Date: ${dateLabel(bill.invoiceDate)}\nDate, Time: ${stamp}\nType: ${bill.billType || "Membership"}\nCreated by: ${bill.createdBy || "—"}\nSales Rep: ${bill.salesRep || "—"}`, dx, partyY + 33, dw, 7.3, false, muted);
  let y = partyY + partyH + 24;
  const tableHeader = () => {
    text("#", L + 8, y, 25, 7, true, muted);
    text("DESCRIPTION", L + 37, y, 200, 7, true, muted);
    text("DURATION", L + 250, y, 70, 7, true, muted);
    text("QTY", L + 328, y, 30, 7, true, muted, "center");
    text("SERVICE FEE", L + 372, y, W - 380, 7, true, muted, "right");
    rule(y + 16, L, W, ink);
    y += 28;
  };
  tableHeader();
  bill.lines.forEach((item, index) => {
    doc.font("Bold").fontSize(9);
    const descH = doc.heightOfString(item.description, { width: 205, lineGap: 3 });
    const rowH = Math.max(64, descH + 45, item.discountInr > 0 ? 94 : 64);
    if (y + rowH > 745) { doc.addPage(); y = 40; tableHeader(); }
    text(String(index + 1).padStart(2, "0"), L + 8, y, 25, 8, false, muted);
    text(item.description, L + 37, y, 205, 9, true);
    text(item.serviceName, L + 37, y + descH + 3, 205, 7.5, false, muted);
    text(`Start ${dateLabel(item.startDate)}    Expiry ${dateLabel(item.expiryDate)}`, L + 37, y + descH + 21, 208, 6.7);
    text(item.duration || "—", L + 250, y, 70);
    text(String(item.quantity), L + 328, y, 30, 8, false, ink, "center");
    const split = Math.round(item.taxInr * 50) / 100;
    const feeRows = [
      ...(item.discountInr > 0 ? [["Fee", money(item.feeInr * item.quantity)], ["Discount", money(item.discountInr)]] : []),
      ["Base Fee", money(item.totalInr - item.taxInr)],
      [`CGST @ ${item.taxRate / 2}%`, money(split)],
      [`SGST @ ${item.taxRate / 2}%`, money(item.taxInr - split)],
    ];
    feeRows.forEach(([key, value], n) => {
      text(key!, L + 367, y + n * 15, 90, 7.2, false, muted);
      text(value!, R - 80, y + n * 15, 72, 7.2, true, ink, "right");
    });
    y += rowH; rule(y); y += 20;
  });
  const summaryH = 210 + (bill.roundingInr ? 22 : 0);
  if (y + summaryH > 745) { doc.addPage(); y = 40; }
  const sx = L + 292, sw = W - 292;
  label(`Payment received · ${dateLabel(bill.invoiceDate)}`, L, y, 270);
  let py = y + 24;
  const paymentH = Math.max(42, bill.payments.length * 23 + 16);
  box(L, y + 16, 270, paymentH);
  if (!bill.payments.length) text("No payment recorded", L + 12, py, 240, 8, false, muted);
  bill.payments.forEach(p => { text(p.mode, L + 12, py, 140, 8, false, muted); text(money(p.amountInr), L + 150, py, 108, 8, true, ink, "right"); py += 23; });
  const halfTax = Math.round(bill.taxInr * 50) / 100;
  let sy = y;
  const sum = (key: string, value: number, color = ink) => {
    text(key, sx, sy, 115, 8, false, muted);
    text(money(value), sx + 112, sy, sw - 112, 8, true, color, "right");
    rule(sy + 18, sx, sw); sy += 24;
  };
  sum("Sub Total", bill.subtotalInr); sum("CGST", halfTax); sum("SGST", bill.taxInr - halfTax); sum("Total Tax", bill.taxInr);
  if (bill.roundingInr) sum("Rounding", bill.roundingInr);
  doc.roundedRect(sx, sy, sw, 38, 6).fill(ink);
  text("TOTAL DUE", sx + 12, sy + 13, 100, 8, false, "#ffffff");
  text(money(bill.totalInr), sx + 100, sy + 11, sw - 112, 12, true, "#ffffff", "right");
  sy += 48; sum("Paid", bill.paidInr, "#15803d"); sum("Balance Due", bill.pendingInr, bill.pendingInr > 0 ? "#b91c1c" : ink);
  let notesY = Math.max(y + 16 + paymentH + 12, py);
  const notes = [
    bill.paymentReceivedInr ? `Payment received now: ${money(bill.paymentReceivedInr)}` : "",
    bill.discountReason ? `Discount reason: ${bill.discountReason}` : "",
    bill.customerNotes ? `Notes: ${bill.customerNotes}` : "",
  ].filter(Boolean).join("\n");
  if (notes) { text(notes, L, notesY, 270, 8, false, muted); notesY = doc.y + 12; }
  y = Math.max(sy + 18, notesY);
  if (y > 720) { doc.addPage(); y = 40; }
  text("This is a computer-generated invoice.", L, y, W, 7.5, false, muted);
  y += 30; rule(y); y += 16;
  label("Terms and conditions", L, y, W); y += 20;
  const columnWidth = (W - 26) / 2;
  let tx = L, ty = y;
  INVOICE_TERMS.forEach(term => {
    doc.font("Body").fontSize(7.2);
    const h = doc.heightOfString(term, { width: columnWidth, lineGap: 3 }) + 12;
    if (ty + h > 792) {
      if (tx === L) { tx = L + columnWidth + 26; ty = y; }
      else { doc.addPage(); y = 38; tx = L; ty = y; }
    }
    text(term, tx, ty, columnWidth, 7.2, false, "#4b5563");
    ty = doc.y + 12;
  });
  y = Math.max(ty, 735);
  if (y > 790) { doc.addPage(); y = 740; }
  rule(y);
  text("Thank you for choosing Iconic Fitness", L, y + 12, W / 2, 8);
  text("support@iconicfitnessindia.com", L + W / 2, y + 12, W / 2, 8, false, muted, "right");
  doc.end();
  return finished;
}

export const renderMemberBillInvoicePdf = renderInvoicePdf;
