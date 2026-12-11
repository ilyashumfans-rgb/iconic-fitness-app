// Printable Invoice for a desk-collected member bill (Add Member & Bill).
// Layout follows the branch CRM invoice: logo + branch address + GSTIN, customer
// block, line table with base fee and CGST/SGST split, totals, payments and the
// full Iconic Fitness terms. Amounts come from the server response.

import { BILLING_COMPANY_NAME, BILLING_GSTIN } from "@/lib/billingIdentity";

export { BILLING_COMPANY_NAME as ICONIC_COMPANY_NAME, BILLING_GSTIN as ICONIC_GSTIN } from "@/lib/billingIdentity";

export type MemberBillEditData = {
  billType: "service" | "package" | "deal";
  invoiceDate: string;
  salesRep: string;
  memberName: string;
  mobile: string;
  taxInclusive: boolean;
  items: {
    packageId: number;
    description: string;
    serviceName: string;
    duration: string;
    startDate: string;
    expiryDate: string;
    sessions: number | null;
    quantity: number;
    feeInr: number;
    discountValue: number;
    discountType: "percent" | "flat";
    taxRate: number;
  }[];
  payments: { mode: "Cash" | "Credit Card" | "Debit Card" | "UPI" | "Bank Transfer" | "Cheque" | "Online" | "Wallet"; amountInr: number }[];
  discountReason: string;
  customerNotes: string;
  internalNotes: string;
  employeeDiscountCode: string;
  employeeDiscount: {
    code: string;
    employeeName: string;
    discountType: "percent" | "flat";
    discountValue: number;
  } | null;
};

export type MemberBillInvoiceData = {
  billId: number;
  gymId?: number;
  billType: string;
  invoiceDate: string; // YYYY-MM-DD (IST)
  createdAt?: string; // ISO timestamp
  salesRep: string;
  createdBy?: string;
  branchName: string;
  branchAddress: string;
  memberName: string;
  mobile: string;
  email?: string;
  taxInclusive: boolean;
  lines: {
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
  }[];
  subtotalInr: number;
  discountInr: number;
  taxInr: number;
  roundingInr: number;
  totalInr: number;
  paidInr: number;
  pendingInr: number;
  payments: { mode: string; amountInr: number }[];
  discountReason: string;
  customerNotes: string;
  editData?: MemberBillEditData;
};

/** Absolute logo URL (srcdoc iframes and new windows need an absolute path). */
export const invoiceLogoUrl = () =>
  `${window.location.origin}${import.meta.env.BASE_URL}media/iconic-crm-logo.webp`;

const PLACE_OF_SUPPLY = "Karnataka";
const STATE_CODE = "29";

export const ICONIC_TERMS = `Make Your Fitness Journey Smarter! Download our Iconic Fitness App today.

Android: https://play.google.com/store/apps/details?id=com.iconicfitness&pcampaignid=web_share
iOS: https://apps.apple.com/in/app/iconic-fitness-app/id6474586819

Iconic Fitness – Terms & Conditions:

1. Refund Policy:
• All payments made towards any service are final and non-refundable. No refunds shall be provided under any circumstances, including partial utilization or non-utilization of services.

2. Service Cancellation:
• Once a service is purchased, it cannot be cancelled or downgraded to a lower-value service.

3. Service Validity:
• All services purchased, including Membership, Personal Training (PT) or any other services, must be utilized within the validity period specified at the time of purchase.
• Any unused services remaining after the expiry of the validity period shall automatically lapse and shall not be extended, refunded, carried forward, or reinstated under any circumstances.

4. Authorized Payments:
• Memberships, PTs or any other Iconic Fitness services payments must be made exclusively through Iconic Fitness officially authorized payment channels only. The Company shall not be responsible for payments made to any personal accounts or any individuals

5. Pending Payments:
• Any outstanding or pending payment must be cleared within 15 days from the date of purchase. If the pending amount is not paid within the stipulated period, Iconic Fitness reserves the right to:
o Convert the purchased service to an equivalent service corresponding to the amount paid; or
o Suspend or cancel the services until all outstanding dues are cleared.

6. Membership Validity & Invoice verification:
• The membership, PT or any other Iconic Fitness service duration and validity mentioned on this invoice are final. Verbal commitments not reflected in the invoice will not be considered valid. Members must verify all invoice details, including membership, PT or any other service type, duration, validity and paid amount everything and report if any discrepancies immediately before leaving the branch.

7. Service Upgradation / Renewal:
• Any request for service upgradation or change of program must be made within 15 days from the date of joining. Upgradation is subject to payment of the applicable price difference.

8. Membership Transfer:
• Membership services may be transferred only from an existing member to a non-member. Applicable transfer charges shall apply.
• Membership transfers will be permitted only after all outstanding dues have been cleared.

9. Membership Freeze:
• Membership freeze is available only for membership plans that specifically include a freeze benefit. Not all membership plans are eligible for this facility.

10. Personal Training (PT) Services:
• Personal Training (PT) services are strictly non-transferable and cannot be transferred to another member, non-member, or any other branch under any circumstances.
• PT services can be utilized only by the original purchaser at the branch where the service was purchased.
• If a Personal Trainer discontinues providing PT services due to resignation, transfer, leave, or any other reason, Iconic Fitness reserves the right to assign another qualified trainer to complete the remaining PT sessions. Members shall not be entitled to claim a refund, cancellation, extension, or transfer of PT services on this basis.

11. Referral Benefit Program:
• Referral benefits are applicable only under the Iconic Fitness Referral Program.
• It must be claimed at the time of the referred client's enrolment and cannot be claimed afterwards.

12. Communication:
• For any feedback, concerns, or queries, please contact us at support@iconicfitnessindia.com.

13. Management Rights:
• Iconic Fitness reserves the right to amend these Terms & Conditions, service policies, pricing, operating hours, offers, and facility rules at its sole discretion.`;

const esc = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const inr = (value: number) =>
  `₹ ${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dmy = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split("-").reverse().join("-") : "—");
const half = (value: number) => Math.round((value / 2) * 100) / 100;

function dateTime(bill: MemberBillInvoiceData): string {
  if (!bill.createdAt) return dmy(bill.invoiceDate);
  const date = new Date(bill.createdAt);
  if (Number.isNaN(date.getTime())) return dmy(bill.invoiceDate);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("day")}-${get("month")}-${get("year")} ${get("hour")}:${get("minute")} ${get("dayPeriod").toUpperCase()}`;
}

const linkify = (text: string) =>
  esc(text).replace(/https?:\/\/[^\s]+/g, (url) => `<a href="${url}">${url}</a>`);

export function memberBillInvoiceHtml(bill: MemberBillInvoiceData, options: { logoUrl?: string } = {}): string {
  const rows = bill.lines
    .map((line, index) => {
      const base = Math.round((line.totalInr - line.taxInr) * 100) / 100;
      const rate = line.taxRate / 2;
      return `<tr class="line">
        <td class="num">${String(index + 1).padStart(2, "0")}</td>
        <td><div class="desc">${esc(line.description)}</div>
          ${line.serviceName ? `<div class="m">${esc(line.serviceName)}</div>` : ""}
          <div class="dates"><span>Start <b>${dmy(line.startDate)}</b></span><span>Expiry <b>${dmy(line.expiryDate)}</b></span></div></td>
        <td>${esc(line.duration || "—")}</td>
        <td class="c">${line.quantity}</td>
        <td class="fee">
          ${line.discountInr ? `<div><span>Fee</span><b>${inr(line.feeInr * line.quantity)}</b></div><div class="disc"><span>Discount</span><b>− ${inr(line.discountInr)}</b></div>` : ""}
          <div><span>Base Fee</span><b>${inr(base)}</b></div>
          <div><span>CGST @ ${rate}%</span><b>${inr(half(line.taxInr))}</b></div>
          <div><span>SGST @ ${rate}%</span><b>${inr(line.taxInr - half(line.taxInr))}</b></div>
        </td>
      </tr>`;
    })
    .join("");

  const cgst = half(bill.taxInr);
  const sgst = Math.round((bill.taxInr - cgst) * 100) / 100;
  const sum = (label: string, value: string, cls = "") => `<div class="row ${cls}"><span>${label}</span><b>${value}</b></div>`;
  const payments = bill.payments.length
    ? bill.payments.map((p) => `<div class="row"><span>${esc(p.mode)}</span><b>${inr(p.amountInr)}</b></div>`).join("")
    : `<div class="m">No payment recorded</div>`;
  const status = bill.pendingInr <= 0 && bill.paidInr > 0 ? "PAID" : bill.paidInr > 0 ? "PART PAID" : "UNPAID";
  const statusCls = status === "PAID" ? "ok" : status === "PART PAID" ? "warn" : "bad";
  const logo = options.logoUrl ? `<img src="${esc(options.logoUrl)}" alt="Iconic Fitness" class="logo">` : "";
  const notes = [
    bill.discountReason ? `<div><b>Discount reason:</b> ${esc(bill.discountReason)}</div>` : "",
    bill.customerNotes ? `<div><b>Notes:</b> ${esc(bill.customerNotes)}</div>` : "",
  ].join("");
  const field = (label: string, value: string) => `<div class="f"><span>${label}</span><b>${value}</b></div>`;

  return `<!doctype html><html><head><meta charset="utf-8"><title>Invoice #${bill.billId}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;padding:28px;background:#eceef1;font-family:"Inter","Segoe UI","Helvetica Neue",Arial,sans-serif;color:#1c1f24;font-size:12px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .page{position:relative;max-width:860px;margin:0 auto;background:#fff;box-shadow:0 10px 40px rgba(17,24,39,.10)}
  .page:before{content:"";display:block;height:6px;background:linear-gradient(90deg,#111 0 70%,#ff6933 70% 100%)}
  .head{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:20px;padding:26px 40px 22px;border-bottom:1px solid #e7e9ed}
  .logo{width:48px;height:48px;border-radius:8px;object-fit:cover;display:block}
  .title{text-align:center}
  .title h1{margin:0;font-family:Georgia,"Times New Roman",serif;font-weight:400;font-size:34px;letter-spacing:10px;color:#111;padding-left:10px}
  .title .rule{width:46px;height:2px;background:#ff6933;margin:8px auto 0}
  .meta{text-align:right;line-height:1.7}
  .meta .lbl{font-size:9.5px;letter-spacing:1.6px;text-transform:uppercase;color:#8a8f98}
  .meta .no{font-size:18px;font-weight:700;color:#111;letter-spacing:.5px}
  .pill{display:inline-block;margin-top:4px;padding:3px 12px;border-radius:999px;font-size:9.5px;font-weight:700;letter-spacing:1.6px;border:1px solid}
  .pill.ok{color:#15803d;border-color:#86efac;background:#f0fdf4} .pill.warn{color:#b45309;border-color:#fcd34d;background:#fffbeb} .pill.bad{color:#b91c1c;border-color:#fca5a5;background:#fef2f2}
  .body{padding:28px 40px 30px}
  .parties{display:grid;grid-template-columns:1.15fr 1fr 1fr;border:1px solid #e7e9ed;border-radius:8px}
  .party{padding:16px 18px;line-height:1.6}
  .party + .party{border-left:1px solid #e7e9ed}
  .party h3{margin:0 0 8px;font-size:9.5px;font-weight:700;letter-spacing:1.8px;text-transform:uppercase;color:#ff6933}
  .party .big{font-size:14px;font-weight:700;color:#111;margin-bottom:2px}
  .f{display:flex;justify-content:space-between;gap:12px} .f span{color:#8a8f98} .f b{font-weight:600;text-align:right;color:#1c1f24}
  .m{color:#6b7280;font-size:11px}
  table{border-collapse:collapse;width:100%}
  .items{margin-top:26px}
  .items th{font-size:9.5px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:#6b7280;text-align:left;padding:0 12px 10px;border-bottom:2px solid #111}
  .items th.c{text-align:center} .items th.r{text-align:right}
  .items td{padding:16px 12px;vertical-align:top;border-bottom:1px solid #e7e9ed;line-height:1.55}
  .num{color:#b0b5bd;font-weight:600;width:34px}
  .desc{font-weight:700;font-size:13px;color:#111}
  .dates{display:flex;gap:16px;margin-top:5px;color:#6b7280;font-size:11px} .dates b{color:#1c1f24;font-weight:600}
  .fee{width:220px} .fee div{display:flex;justify-content:space-between;gap:8px;font-size:11px;padding:1px 0} .fee span{color:#8a8f98} .fee .disc b{color:#15803d}
  .c{text-align:center} .r{text-align:right}
  .bottom{display:grid;grid-template-columns:1fr 310px;gap:28px;margin-top:24px;align-items:start}
  .sub h3{margin:0 0 8px;font-size:9.5px;font-weight:700;letter-spacing:1.8px;text-transform:uppercase;color:#ff6933}
  .row{display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid #f0f1f3}
  .row span{color:#4b5563} .row b{font-weight:600;color:#111}
  .pay{border:1px solid #e7e9ed;border-radius:8px;padding:14px 16px}
  .pay .row:last-child{border-bottom:none}
  .totals{padding:0 2px}
  .totals .due{margin:10px 0 4px;padding:14px 16px;background:#111;border-radius:8px;border:none;align-items:center}
  .totals .due span{color:#d1d5db;font-size:11px;letter-spacing:1.4px;text-transform:uppercase}
  .totals .due b{color:#fff;font-size:18px}
  .totals .paid b{color:#15803d} .totals .bal{border:none}
  .totals .bal b{color:${bill.pendingInr > 0 ? "#b91c1c" : "#111"}}
  .notes{margin-top:14px;padding:12px 14px;background:#fafafa;border-left:3px solid #ff6933;line-height:1.6;color:#374151}
  .terms{margin-top:30px;padding-top:18px;border-top:1px solid #e7e9ed}
  .terms h2{margin:0 0 10px;font-size:9.5px;font-weight:700;letter-spacing:1.8px;color:#ff6933}
  .terms div{white-space:pre-wrap;line-height:1.65;font-size:10.5px;color:#4b5563;column-count:2;column-gap:28px}
  .terms a{color:inherit;text-decoration:none}
  .sign{display:flex;justify-content:space-between;align-items:flex-end;margin-top:30px;color:#6b7280;font-size:11px}
  .sign .line{width:200px;border-top:1px solid #9ca3af;padding-top:6px;text-align:center}
  .foot{border-top:1px solid #e7e9ed;padding:14px 40px;display:flex;justify-content:space-between;color:#8a8f98;font-size:10.5px}
  .foot b{color:#111}
  @media print{body{padding:0;background:#fff}.page{box-shadow:none}}
</style></head><body><div class="page">
  <div class="head">
    <div>${logo}</div>
    <div class="title"><h1>INVOICE</h1><div class="rule"></div></div>
    <div class="meta">
      <div class="lbl">Invoice No</div>
      <div class="no">#${bill.billId}</div>
      <span class="pill ${statusCls}">${status}</span>
    </div>
  </div>
  <div class="body">
    <div class="parties">
      <div class="party"><h3>From</h3>
        <div class="big">${esc(BILLING_COMPANY_NAME)}</div>
        <div class="m">${esc(bill.branchName || "Iconic Fitness")}</div>
        ${bill.branchAddress ? `<div class="m">${esc(bill.branchAddress)}</div>` : ""}
        <div class="m" style="margin-top:6px">GSTIN&nbsp; <b style="color:#111">${BILLING_GSTIN}</b></div>
      </div>
      <div class="party"><h3>Bill to</h3>
        <div class="big">${esc(bill.memberName)}</div>
        <div>${esc(bill.mobile)}</div>
        ${bill.email ? `<div class="m">${esc(bill.email)}</div>` : ""}
        <div class="m" style="margin-top:6px">Place of Supply: ${PLACE_OF_SUPPLY} · State Code: ${STATE_CODE}</div>
      </div>
      <div class="party"><h3>Details</h3>
        ${field("Invoice Date", dmy(bill.invoiceDate))}
        ${field("Date, Time", dateTime(bill))}
        ${field("Type", `<i style="font-style:normal;text-transform:capitalize">${esc(bill.billType)}</i>`)}
        ${bill.createdBy ? field("Created by", esc(bill.createdBy)) : ""}
        ${field("Sales Rep", esc(bill.salesRep || "—"))}
      </div>
    </div>

    <table class="items">
      <thead><tr><th>#</th><th>Description</th><th>Duration</th><th class="c">Qty</th><th class="r">Service Fee</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>

    <div class="bottom">
      <div class="sub">
        <h3>Payment received${bill.paidInr > 0 ? ` · ${dmy(bill.invoiceDate)}` : ""}</h3>
        <div class="pay">${payments}</div>
        ${notes ? `<div class="notes">${notes}</div>` : ""}
      </div>
      <div class="totals">
        ${sum("Sub Total", inr(bill.subtotalInr))}
        ${sum("CGST", inr(cgst))}
        ${sum("SGST", inr(sgst))}
        ${sum("Total Tax", inr(bill.taxInr))}
        ${bill.roundingInr ? sum("Rounding", inr(bill.roundingInr)) : ""}
        ${sum("Total Due", inr(bill.totalInr), "due")}
        ${sum("Paid", inr(bill.paidInr), "paid")}
        ${sum("Balance Due", inr(bill.pendingInr), "bal")}
      </div>
    </div>

    <div class="sign">
      <div>This is a computer-generated invoice.</div>
    </div>

    <div class="terms"><h2>TERMS AND CONDITIONS</h2><div>${linkify(ICONIC_TERMS)}</div></div>
  </div>
  <div class="foot"><span>Thank you for choosing <b>Iconic Fitness</b></span><span>support@iconicfitnessindia.com</span></div>
</div></body></html>`;
}
