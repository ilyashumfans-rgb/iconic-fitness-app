import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetStaffSalesDashboardQueryKey,
  useRetryStaffSalesInvoice,
  type StaffSalesDashboardResponse,
} from "@workspace/api-client-react";
import { ArrowUpRight, CalendarClock, IndianRupee, Phone } from "lucide-react";
import { Link } from "wouter";
import { MemberBillsPanel } from "@/components/staff/MemberBillsPanel";
import { staffApi } from "@/lib/staffApi";
import { Failed } from "./Sales360";
import { PaymentCollectionsTable, type PaymentCollectionColumn, type PaymentCollectionRow } from "./PaymentCollectionsTable";

const money = (value: number) => `₹${Math.round(value || 0).toLocaleString("en-IN")}`;

const dateTime = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
      });
};

const dateOnly = (value: string) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00Z`) : new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "numeric",
        month: "short",
      });
};

const mobileDigits = (mobile: string) => mobile.replace(/\D/g, "").slice(-10);
const callTaskFilterHref = (status: "due" | "missed", assignedTo: string | null) => {
  const params = new URLSearchParams({ status });
  params.set("assignedTo", assignedTo ?? "__unassigned__");
  return `/staff/enquiries?${params.toString()}`;
};

type DetailTab = "calls" | "followups" | "enquiries" | "invoices";

function Card({
  children,
  className = "",
  id,
}: {
  children: React.ReactNode;
  className?: string;
  id?: string;
}) {
  return <section id={id} className={`s360-card scroll-mt-24 overflow-hidden ${className}`}>{children}</section>;
}

function Heading({ eyebrow, title, count }: { eyebrow: string; title: string; count?: number }) {
  return (
    <header className="flex items-center justify-between border-b border-[#f1f1f2] px-4 py-3">
      <div>
        <p className="text-[9px] font-bold uppercase tracking-[.13em] text-[#858982]">{eyebrow}</p>
        <h3 className="mt-0.5 text-[15px] font-bold text-[#1d1f24]">{title}</h3>
      </div>
      {count !== undefined && <span className="rounded-md bg-[#f5f5f4] px-2 py-1 text-[10px] font-semibold tabular-nums text-[#70746d]">{count}</span>}
    </header>
  );
}

function Status({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex rounded-full border border-[#e8e8e2] bg-[#fbfaf7] px-2 py-1 text-[10px] font-semibold text-[#687061]">{children}</span>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-5 py-8 text-center text-xs text-[#81877b]">{children}</p>;
}

function DeliveryLabel({ status, channel }: { status: string; channel: "email" | "whatsapp" }) {
  const label = status === "sent" ? "Sent"
    : status === "pending" ? "Queued"
      : status === "failed" ? "Failed"
        : status === "needs_setup" ? "Setup needed"
          : status === "skipped" ? (channel === "whatsapp" ? "Not opted in" : "No email")
            : status === "not_queued" ? "Not queued" : status;
  return <span className={status === "failed" ? "text-red-600" : status === "sent" ? "text-emerald-700" : "text-[#72766f]"}>{label}</span>;
}

export function StaffSalesDetails({
  data,
  loading,
  failed,
  onRetry,
  showSales,
  showEnquiries,
  showPaymentCollections = true,
  memberHref,
  collectionColumns,
  collectionDialogs,
}: {
  memberHref?: (row: PaymentCollectionRow) => string | null;
  collectionColumns?: PaymentCollectionColumn[];
  /** Dialogs used by the collection columns (e.g. Assign services). */
  collectionDialogs?: React.ReactNode;
  data?: StaffSalesDashboardResponse;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  showSales: boolean;
  showEnquiries: boolean;
  /** Set false when the page shows the payment collections table elsewhere. */
  showPaymentCollections?: boolean;
}) {
  const queryClient = useQueryClient();
  const retryInvoice = useRetryStaffSalesInvoice();
  const [retryingId, setRetryingId] = useState<number | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);

  const retryInvoiceDelivery = async (id: number) => {
    setRetryingId(id);
    setRetryError(null);
    try {
      await retryInvoice.mutateAsync({ bookingId: id });
      await queryClient.invalidateQueries({ queryKey: getGetStaffSalesDashboardQueryKey() });
    } catch (error) {
      setRetryError(error instanceof Error ? error.message : "Could not retry invoice delivery.");
    } finally {
      setRetryingId(null);
    }
  };

  const collectionRows = data?.recentCollections ?? [];
  const tabs = ([
    showEnquiries && ["calls", "Calls needing attention", data?.summary.callTasksDue],
    showEnquiries && ["followups", "Follow-ups", data?.followUps.length],
    showEnquiries && ["enquiries", "Recent enquiries", data?.recentEnquiries.length],
    showSales && ["invoices", "Invoice delivery", collectionRows.length],
  ].filter(Boolean) as [DetailTab, string, number | undefined][]);
  const [tab, setTab] = useState<DetailTab | null>(null);
  const activeTab = tabs.some(([key]) => key === tab) ? tab : tabs[0]?.[0] ?? null;
  const shows = (key: DetailTab) => activeTab === key;

  return (
    <div className="space-y-3">
      {showSales && showPaymentCollections && (
        <div id="staff-recent-collections" className="scroll-mt-24"><PaymentCollectionsTable
          testId="sales360-payment-collections"
          rows={data?.paymentCollections ?? []}
          loading={loading}
          error={failed ? <div className="p-5"><Failed onRetry={onRetry} /></div> : undefined}
          viewAllHref="#staff-recent-collections"
          empty="Your paid memberships and desk bills will appear here."
          memberHref={memberHref}
          extraColumns={collectionColumns}
        />{collectionDialogs}</div>
      )}
      {tabs.length > 0 && (
        <div role="tablist" aria-label="Sales work details" className="flex flex-wrap gap-1 rounded-lg border border-[#eadfd8] bg-white p-1" data-testid="sales360-detail-tabs">
          {tabs.map(([key, label, count]) => (
            <button key={key} type="button" role="tab" aria-selected={activeTab === key} onClick={() => setTab(key)}
              data-testid={`sales360-tab-${key}`}
              className={`rounded-md px-3 py-1.5 text-[12px] font-bold transition-colors ${activeTab === key ? "bg-[#ff6933] text-white" : "text-[#5f626a] hover:bg-[#fff3ea] hover:text-[#c94d12]"}`}>
              {label}{typeof count === "number" ? ` · ${count}` : ""}
            </button>
          ))}
        </div>
      )}
      {showEnquiries && shows("calls") && (
        <Card>
          <Heading eyebrow="Call taskboard" title="Calls needing attention" />
          {loading ? (
            <div className="h-20 animate-pulse bg-white" role="status" aria-label="Loading call tasks" />
          ) : failed ? (
            <div className="p-5"><Failed onRetry={onRetry} /></div>
          ) : data?.callTaskAssignees.length ? (
            <div className="overflow-x-auto">
              <div className="min-w-[420px]">
                <div className="grid grid-cols-[minmax(0,1fr)_100px_100px] gap-3 border-b border-[#efefeb] bg-[#fbfaf7] px-4 py-2 text-[9px] font-bold uppercase tracking-[.12em] text-[#858982]">
                  <span>Assigned teammate</span>
                  <span className="text-center">Due today · {data.summary.callTasksDue}</span>
                  <span className="text-center">Missed · {data.summary.callTasksMissed}</span>
                </div>
                <ul className="divide-y divide-[#efefeb]">
                  {data.callTaskAssignees.map((assignee, index) => (
                    <li key={assignee.assignedTo ?? "unassigned"} className="grid grid-cols-[minmax(0,1fr)_100px_100px] items-center gap-3 px-4 py-2.5">
                      <span className="truncate text-xs font-semibold text-[#30332f]">{assignee.assignedTo ?? "Unassigned"}</span>
                      <Link href={callTaskFilterHref("due", assignee.assignedTo)} aria-label={`Show calls due today for ${assignee.assignedTo ?? "unassigned calls"}`} data-testid={`sales360-call-due-${index}`} className="rounded border border-[#e8e8e2] bg-[#fbfaf7] px-3 py-1.5 text-center text-sm font-bold tabular-nums text-[#a64d31] hover:bg-[#fff8f4]">
                        {assignee.due}
                      </Link>
                      <Link href={callTaskFilterHref("missed", assignee.assignedTo)} aria-label={`Show missed calls for ${assignee.assignedTo ?? "unassigned calls"}`} data-testid={`sales360-call-missed-${index}`} className="rounded border border-[#e8e8e2] bg-[#fbfaf7] px-3 py-1.5 text-center text-sm font-bold tabular-nums text-[#a64d31] hover:bg-[#fff8f4]">
                        {assignee.missed}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ) : (
            <Empty>No calls need attention right now.</Empty>
          )}
        </Card>
      )}

      {(showSales || showEnquiries) && (
        <div className="grid gap-4">
          {showSales && shows("invoices") && (
            <Card id="staff-invoice-delivery">
              <Heading eyebrow="Latest activity" title="Online membership invoice delivery" count={collectionRows.length} />
              {loading ? (
                <div className="space-y-3 p-4">{[1, 2, 3].map((index) => <div key={index} className="h-10 animate-pulse rounded bg-[#f3f3ef]" />)}</div>
              ) : failed ? (
                <div className="p-5"><Failed onRetry={onRetry} /></div>
              ) : collectionRows.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[650px] text-left text-xs">
                    <thead className="bg-[#fafafa] text-[9px] font-bold uppercase tracking-[.12em] text-[#858982]">
                      <tr>
                        <th className="px-4 py-2.5">Member</th>
                        <th className="px-3 py-2.5">Package</th>
                        <th className="px-3 py-2.5">Paid</th>
                        <th className="px-3 py-2.5">Invoice delivery</th>
                        <th className="px-4 py-2.5 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#efefeb]">
                      {collectionRows.map((row) => {
                        const canRetry = [row.invoiceStatus, row.emailDeliveryStatus, row.whatsappDeliveryStatus].includes("failed") ||
                          [row.emailDeliveryStatus, row.whatsappDeliveryStatus].includes("needs_setup");
                        return (
                          <tr key={row.id} data-testid={`sales360-collection-${row.id}`} className="hover:bg-[#fafaf8]">
                            <td className="px-4 py-3 font-semibold text-[#30332f]">{row.memberName}</td>
                            <td className="px-3 py-3 text-[#72766f]">{row.packageName}</td>
                            <td className="whitespace-nowrap px-3 py-3 text-[#72766f]">{dateTime(row.paidAt)}</td>
                            <td className="px-3 py-3">
                              <div className="space-y-1 text-[10px]">
                                <p>Invoice · {row.invoiceNumber || row.invoiceStatus}</p>
                                <p>Email · <DeliveryLabel status={row.emailDeliveryStatus} channel="email" /></p>
                                <p>WhatsApp · <DeliveryLabel status={row.whatsappDeliveryStatus} channel="whatsapp" /></p>
                                {canRetry && (
                                  <button type="button" onClick={() => void retryInvoiceDelivery(row.id)} disabled={retryingId === row.id} data-testid={`sales360-retry-invoice-${row.id}`} className="font-semibold text-[#b54f30] underline disabled:opacity-50">
                                    {retryingId === row.id ? "Retrying…" : "Retry delivery"}
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right font-bold tabular-nums text-[#548341]">{money(row.amountInr)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="px-5 py-9 text-center">
                  <div className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-[#f3f3ef] text-[#7a8077]"><IndianRupee className="h-5 w-5" /></div>
                  <p className="mt-3 text-sm font-bold text-[#394033]">No collections recorded yet</p>
                  <p className="mt-1 text-xs text-[#81877b]">Your paid memberships will appear here.</p>
                </div>
              )}
              {retryError && <p role="alert" className="border-t border-red-100 bg-red-50 px-4 py-2 text-xs text-red-700">{retryError}</p>}
              <details className="border-t border-[#e9e9e5]">
                <summary className="cursor-pointer px-4 py-3 text-xs font-bold text-[#c94d12]">All bill records and invoice tools</summary>
                <div className="p-3 sm:p-4">
                  <MemberBillsPanel
                    load={staffApi.memberProfiles.bills}
                    loadBill={staffApi.memberProfiles.bill}
                    loadPtMembershipPayments={staffApi.memberProfiles.ptOnlinePayments}
                  />
                </div>
              </details>
            </Card>
          )}

          {showEnquiries && shows("followups") && (
            <Card>
              <Heading eyebrow="Work queue" title="Follow-ups" count={data?.followUps.length ?? 0} />
              {loading ? (
                <div className="space-y-3 p-4">{[1, 2, 3].map((index) => <div key={index} className="h-14 animate-pulse rounded bg-[#f3f3ef]" />)}</div>
              ) : failed ? (
                <div className="p-5"><Failed onRetry={onRetry} /></div>
              ) : data?.followUps.length ? (
                <ul className="divide-y divide-[#efefeb]">
                  {data.followUps.map((item) => {
                    const digits = mobileDigits(item.mobile);
                    return (
                      <li key={item.id} data-testid={`sales360-follow-up-${item.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-[#fafaf8]">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${item.callTag === "hot" ? "bg-[#d46b3e]" : item.callTag === "warm" ? "bg-[#d5a747]" : "bg-[#96a08b]"}`} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-[#30332f]">{item.memberName}</p>
                          <p className="mt-1 text-[10px] text-[#81877b]">{item.callTag ? `${item.callTag} · ` : ""}{item.status} · {dateOnly(item.followUpAt)}</p>
                        </div>
                        {item.mobile && <div className="flex gap-1.5">
                          <a aria-label={`Call ${item.memberName}`} href={`tel:${item.mobile}`} className="grid h-8 w-8 place-items-center rounded-full border border-[#e6e6e2] text-[#5b6654] hover:text-[#ff6933]"><Phone className="h-3.5 w-3.5" /></a>
                          {digits.length === 10 && <a aria-label={`Message ${item.memberName} on WhatsApp`} href={`https://wa.me/91${digits}`} target="_blank" rel="noreferrer" className="grid h-8 w-8 place-items-center rounded-full border border-[#e6e6e2] text-[#5b6654] hover:text-[#ff6933]"><ArrowUpRight className="h-3.5 w-3.5" /></a>}
                        </div>}
                      </li>
                    );
                  })}
                </ul>
              ) : <Empty><CalendarClock className="mx-auto mb-2 h-5 w-5 text-[#99a28f]" />Nothing due in your queue. Saved follow-up dates will show here.</Empty>}
            </Card>
          )}
        </div>
      )}

      {showEnquiries && shows("enquiries") && (
        <Card>
          <Heading eyebrow="Member pipeline" title="Recent enquiries" count={data?.recentEnquiries.length ?? 0} />
          {loading ? (
            <div className="space-y-3 p-4">{[1, 2, 3].map((index) => <div key={index} className="h-10 animate-pulse rounded bg-[#f3f3ef]" />)}</div>
          ) : failed ? (
            <div className="p-5"><Failed onRetry={onRetry} /></div>
          ) : data?.recentEnquiries.length ? (
            <div className="divide-y divide-[#efefeb]">
              {data.recentEnquiries.map((item) => (
                <div key={item.id} data-testid={`sales360-enquiry-${item.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-[#fafaf8]">
                  <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#fff1eb] text-[10px] font-extrabold text-[#a64d31]">{item.memberName.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase()}</div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-[#30332f]">{item.memberName}</p>
                    <p className="mt-0.5 text-[10px] text-[#81877b]">{item.mobile} · {dateOnly(item.createdAt)}</p>
                  </div>
                  <Status>{item.status}</Status>
                  {item.mobile && <a data-testid={`sales360-call-enquiry-${item.id}`} href={`tel:${item.mobile}`} aria-label={`Call ${item.memberName}`} className="grid h-8 w-8 place-items-center rounded-full text-[#67735e] hover:bg-[#fff1eb] hover:text-[#ff6933]"><Phone className="h-3.5 w-3.5" /></a>}
                </div>
              ))}
            </div>
          ) : (
            <Empty><Link href="/staff/leads" className="font-semibold text-[#c94d12] hover:underline">No enquiries recorded yet. Add an enquiry.</Link></Empty>
          )}
        </Card>
      )}
    </div>
  );
}
