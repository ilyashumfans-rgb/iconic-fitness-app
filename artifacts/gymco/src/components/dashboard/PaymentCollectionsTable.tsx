import type { ReactNode } from "react";
import { CalendarDays } from "lucide-react";
import { Link } from "wouter";

export type PaymentCollectionRow = {
  kind: "booking" | "bill";
  id: number;
  memberName: string;
  branchName: string;
  packageName: string;
  paymentModes: string[];
  amountInr: number;
  paidAt: string;
  salesExecutive: string;
  incentiveInr: number | null;
  financeStatus: "pending" | "approved";
  approvedBy: string | null;
  approvedAt: string | null;
  mobile?: string;
};

/** Extra column rendered right after Status. */
export type PaymentCollectionColumn = { title: string; render: (row: PaymentCollectionRow) => ReactNode; className?: string };

const money = (v: number) => `₹ ${Math.round(v || 0).toLocaleString("en-IN")}`;
const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true });
};

function modeClass(mode: string) {
  const m = mode.toLowerCase();
  if (m.includes("cash")) return "bg-[#22c55e]";
  if (m.includes("razorpay")) return "bg-[#2563eb]";
  if (m.includes("bharat")) return "bg-[#c084fc]";
  if (m.includes("upi") || m.includes("gpay") || m.includes("phonepe")) return "bg-[#0ea5e9]";
  if (m.includes("card")) return "bg-[#6366f1]";
  if (m.includes("airpay") || m.includes("online")) return "bg-[#f97316]";
  return "bg-[#64748b]";
}

export function FinanceStatusPill({ status, title }: { status: "pending" | "approved"; title?: string }) {
  return status === "approved"
    ? <span title={title} className="inline-flex min-w-[84px] justify-center rounded-full bg-[#16a34a] px-3 py-1 text-xs font-semibold text-white">Approved</span>
    : <span title={title} className="inline-flex min-w-[84px] justify-center rounded-full bg-[#fcd34d] px-3 py-1 text-xs font-semibold text-[#3f3f46]">Pending</span>;
}

/** "Recent Payment Collections" table. `action` renders an extra cell per row (Finance page). */
export function PaymentCollectionsTable({
  rows, loading, error, viewAllHref, title = "Recent Payment Collections", action, empty = "No paid collections yet.", testId,
  memberHref, extraColumns = [],
}: {
  /** When set and non-null, the member name links to their profile. */
  memberHref?: (row: PaymentCollectionRow) => string | null;
  extraColumns?: PaymentCollectionColumn[];
  rows: PaymentCollectionRow[];
  loading?: boolean;
  error?: ReactNode;
  viewAllHref?: string;
  title?: string;
  action?: (row: PaymentCollectionRow) => ReactNode;
  empty?: string;
  testId?: string;
}) {
  return (
    <section className="rounded-2xl border border-[#eceef2] bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.05)]" data-testid={testId}>
      <div className="mb-3 flex items-center gap-3">
        <span className="grid h-8 w-8 place-items-center rounded-md bg-[#f97316] text-white"><CalendarDays className="h-5 w-5" /></span>
        <h3 className="flex-1 text-[17px] font-semibold text-[#111827]">{title}</h3>
        {viewAllHref && <a href={viewAllHref} className="text-sm font-semibold text-[#ea580c] hover:underline">View All</a>}
      </div>
      {error ? error : loading ? (
        <div className="space-y-2">{[1, 2, 3].map((i) => <div key={i} className="h-9 animate-pulse rounded bg-[#f3f4f6]" />)}</div>
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-[#6b7280]">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-left text-sm">
            <thead>
              <tr className="bg-[#f8f9fb] text-[13px] font-medium text-[#1f2937]">
                <th className="rounded-l-md px-3 py-2">#</th>
                <th className="px-3 py-2">Member Name</th>
                <th className="px-3 py-2">Branch</th>
                <th className="px-3 py-2">Package</th>
                <th className="px-3 py-2 text-center">Pay Mode</th>
                <th className="px-3 py-2">Amount</th>
                <th className="px-3 py-2">Date &amp; Time</th>
                <th className="px-3 py-2">Sales Executive</th>
                <th className="px-3 py-2">Incentive</th>
                <th className={`px-3 py-2 text-center ${action || extraColumns.length ? "" : "rounded-r-md"}`}>Status</th>
                {extraColumns.map((column, i) => <th key={column.title} className={`px-3 py-2 ${!action && i === extraColumns.length - 1 ? "rounded-r-md" : ""}`}>{column.title}</th>)}
                {action && <th className="rounded-r-md px-3 py-2 text-center">Finance</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={`${row.kind}-${row.id}`} className="border-b border-[#f1f2f4] last:border-0" data-testid={`payment-collection-${row.kind}-${row.id}`}>
                  <td className="px-3 py-2 text-[#374151]">{index + 1}</td>
                  <td className="px-3 py-2 font-semibold text-[#111827]">{(() => {
                    const href = memberHref?.(row);
                    return href
                      ? <Link href={href} className="text-[#c2410c] hover:underline" data-testid={`link-collection-member-${row.kind}-${row.id}`}>{row.memberName}</Link>
                      : row.memberName;
                  })()}</td>
                  <td className="px-3 py-2 text-[#374151]">{row.branchName}</td>
                  <td className="max-w-[180px] truncate px-3 py-2 text-[#374151]" title={row.packageName}>{row.packageName}</td>
                  <td className="px-3 py-2 text-center">
                    <div className="flex flex-wrap justify-center gap-1">
                      {(row.paymentModes.length ? row.paymentModes : ["—"]).map((mode) => (
                        <span key={mode} className={`inline-flex min-w-[64px] justify-center rounded-full px-3 py-0.5 text-xs font-medium text-white ${modeClass(mode)}`}>{mode}</span>
                      ))}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-[#111827]">{money(row.amountInr)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-[#374151]">{when(row.paidAt)}</td>
                  <td className="px-3 py-2 text-[#374151]">{row.salesExecutive}</td>
                  <td className="whitespace-nowrap px-3 py-2 font-medium text-[#c2410c]">{row.incentiveInr === null ? "—" : money(row.incentiveInr)}</td>
                  <td className="px-3 py-2 text-center">
                    <FinanceStatusPill status={row.financeStatus} title={row.approvedBy ? `Approved by ${row.approvedBy}${row.approvedAt ? ` · ${when(row.approvedAt)}` : ""}` : "Waiting for Finance approval"} />
                  </td>
                  {extraColumns.map((column) => <td key={column.title} className={`px-3 py-2 align-top text-[13px] ${column.className ?? ""}`}>{column.render(row)}</td>)}
                  {action && <td className="px-3 py-2 text-center">{action(row)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
