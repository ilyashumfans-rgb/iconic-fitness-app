import { BILLING_COMPANY_NAME, BILLING_GSTIN } from "@/lib/billingIdentity";

export type StoreOrderInvoiceData = {
  id: number;
  invoiceNumber?: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  shippingAddress: string;
  shippingCity: string;
  shippingPincode: string;
  totalInr: number;
  subtotalInr?: number;
  cgstInr?: number;
  sgstInr?: number;
  shippingInr?: number;
  pointsRedeemedInr?: number;
  discountInr?: number;
  paymentMethod: string;
  paymentReference?: string;
  status: string;
  paidAt?: string | null;
  createdAt: string;
  items: Array<{
    productName: string;
    unitPriceInr: number;
    qty: number;
    variant?: string;
  }>;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function money(value: number): string {
  return `₹${Math.round(value).toLocaleString("en-IN")}`;
}

function dateLabel(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

function statusLabel(status: string): string {
  return status.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

const COMPANY_ADDRESS =
  "No./Flat No. 43, 1st Block, Koramangala, Bengaluru Urban, Karnataka 560034, India";
const COMPANY_EMAIL = "iconicfitnessindia@gmail.com";
const COMPANY_PHONE = "070262 76888";
const COMPANY_LOGO =
  "https://iconicfitnessindia.com/media/iconic-fitness-logo-transparent.png";

export function buildStoreOrderInvoiceHtml(order: StoreOrderInvoiceData): string {
  const invoiceNumber =
    order.invoiceNumber ?? `INV-STORE-${String(order.id).padStart(6, "0")}`;
  const lineItems = order.items.map((item) => `
    <tr>
      <td><strong>${escapeHtml(item.productName)}</strong>${item.variant ? `<br><span class="muted">${escapeHtml(item.variant)}</span>` : ""}</td>
      <td class="center">${item.qty}</td>
      <td class="right">${money(item.unitPriceInr)}</td>
      <td class="right">${money(item.unitPriceInr * item.qty)}</td>
    </tr>`).join("");
  const address = [order.shippingAddress, order.shippingCity, order.shippingPincode]
    .filter(Boolean)
    .join(", ");
  const paymentStatus = order.paidAt
    ? `Paid on ${dateLabel(order.paidAt)}`
    : `Not confirmed · ${statusLabel(order.status)}`;
  const totals = [
    (order.subtotalInr ?? 0) > 0 ? `<div class="total-row"><span>Subtotal</span><span>${money(order.subtotalInr ?? 0)}</span></div>` : "",
    (order.cgstInr ?? 0) > 0 ? `<div class="total-row"><span>CGST</span><span>${money(order.cgstInr ?? 0)}</span></div>` : "",
    (order.sgstInr ?? 0) > 0 ? `<div class="total-row"><span>SGST</span><span>${money(order.sgstInr ?? 0)}</span></div>` : "",
    (order.shippingInr ?? 0) > 0 ? `<div class="total-row"><span>Shipping</span><span>${money(order.shippingInr ?? 0)}</span></div>` : "",
    (order.pointsRedeemedInr ?? 0) > 0 ? `<div class="total-row"><span>Points redeemed</span><span>−${money(order.pointsRedeemedInr ?? 0)}</span></div>` : "",
    (order.discountInr ?? 0) > 0 ? `<div class="total-row"><span>Discount</span><span>−${money(order.discountInr ?? 0)}</span></div>` : "",
  ].join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Invoice ${escapeHtml(invoiceNumber)}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 36px; color: #17211b; background: #fff; font: 14px/1.5 Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .sheet { max-width: 850px; margin: 0 auto; }
    .top { display: flex; justify-content: space-between; gap: 24px; align-items: flex-start; padding-bottom: 22px; border-bottom: 2px solid #82c91e; }
    .seller { max-width: 490px; color: #465047; font-size: 11px; line-height: 1.45; }
    .seller-logo { display: block; width: 178px; height: 48px; margin: 0 0 7px; object-fit: contain; object-position: left center; }
    .seller-name { color: #1e3212; font-size: 15px; font-weight: 800; }
    .seller-details { margin-top: 2px; }
    .seller-details strong { color: #303a31; }
    .invoice-title { flex: 0 0 auto; }
    h1 { margin: 0; font-size: 25px; letter-spacing: .08em; text-align: right; }
    .invoice-meta { margin-top: 5px; color: #667085; font-size: 12px; text-align: right; }
    .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; margin: 26px 0; }
    .label { margin-bottom: 7px; color: #778078; font-size: 10px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; }
    .meta p { margin: 2px 0; }
    .muted { color: #737d75; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; }
    th { padding: 10px 8px; border-bottom: 1px solid #cfd6d0; color: #737d75; font-size: 10px; letter-spacing: .1em; text-align: left; text-transform: uppercase; }
    td { padding: 13px 8px; border-bottom: 1px solid #e7ebe7; vertical-align: top; }
    .center { text-align: center; }
    .right { text-align: right; white-space: nowrap; }
    .totals { width: min(340px, 100%); margin: 20px 0 0 auto; }
    .total-row { display: flex; justify-content: space-between; gap: 16px; padding: 5px 2px; color: #59645c; }
    .grand { margin-top: 8px; padding: 12px 2px 0; border-top: 2px solid #1e3212; color: #17211b; font-size: 18px; font-weight: 800; }
    .payment { display: flex; justify-content: space-between; gap: 16px; margin-top: 24px; padding: 14px 16px; border: 1px solid #e0e7dc; border-radius: 10px; background: #f7faf5; }
    .notice { margin-top: 28px; padding-top: 14px; border-top: 1px solid #e7ebe7; color: #778078; font-size: 11px; }
    @media (max-width: 600px) { body { padding: 20px 16px; } .top { flex-direction: column; gap: 16px; } .seller { max-width: 100%; } .seller-logo { width: 150px; height: 42px; } .invoice-title { align-self: flex-end; } h1 { font-size: 20px; } .meta-grid { gap: 16px; } }
    @media print { body { padding: 0; } .sheet { max-width: none; } }
  </style>
</head>
<body>
  <main class="sheet">
    <header class="top">
      <div class="seller">
        <img class="seller-logo" src="${COMPANY_LOGO}" alt="Iconic Fitness logo">
        <div class="seller-name">${BILLING_COMPANY_NAME}</div>
        <div class="seller-details">${COMPANY_ADDRESS}</div>
        <div class="seller-details"><strong>GSTIN:</strong> ${BILLING_GSTIN}</div>
        <div class="seller-details">${COMPANY_EMAIL} · ${COMPANY_PHONE}</div>
      </div>
      <div class="invoice-title"><h1>INVOICE</h1><div class="invoice-meta">${escapeHtml(invoiceNumber)}<br>Issued ${dateLabel(order.createdAt)}</div></div>
    </header>
    <section class="meta-grid">
      <div class="meta">
        <div class="label">Billed to</div>
        <p><strong>${escapeHtml(order.customerName || "Customer")}</strong></p>
        <p>${escapeHtml(order.customerEmail || "—")}</p>
        <p>${escapeHtml(order.customerPhone || "—")}</p>
      </div>
      <div class="meta">
        <div class="label">Billing address</div>
        <p>${escapeHtml(address || "—")}</p>
      </div>
    </section>
    <table>
      <thead><tr><th>Item</th><th class="center">Qty</th><th class="right">Unit price</th><th class="right">Amount</th></tr></thead>
      <tbody>${lineItems || '<tr><td colspan="4">No items recorded</td></tr>'}</tbody>
    </table>
    <section class="totals">
      ${totals}
      <div class="total-row grand"><span>Total</span><span>${money(order.totalInr)}</span></div>
    </section>
    <section class="payment">
      <div><div class="label">Payment method</div><strong>${escapeHtml(statusLabel(order.paymentMethod))}</strong>${order.paymentReference ? `<div class="muted">Reference: ${escapeHtml(order.paymentReference)}</div>` : ""}</div>
      <div style="text-align:right"><div class="label">Payment status</div><strong>${escapeHtml(paymentStatus)}</strong></div>
    </section>
    <footer class="notice">This Iconic Fitness billing document is not an official GST tax invoice.</footer>
  </main>
</body>
</html>`;
}
