import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  getGetStaffSalesDashboardQueryKey,
  useGetStaffSalesDashboard,
  useRetryStaffSalesInvoice,
} from "@workspace/api-client-react";
import { Link } from "wouter";
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  CalendarClock,
  ClipboardList,
  IndianRupee,
  Mail,
  MessageCircle,
  Phone,
  RefreshCw,
  Search,
  Target,
  Hourglass,
  TrendingUp,
  Trophy,
  UsersRound,
  Wallet,
} from "lucide-react";
import { PermissionGate, StaffLayout } from "@/components/staff/StaffLayout";
import { Donut, Failed, Panel, RankList, Sales360Heading, Skel, StatCard, TrendChart, Unavailable, istDay, lastDays } from "@/components/dashboard/Sales360";
import { SalesAddMemberSheet } from "@/components/staff/SalesAddMemberSheet";
import { MemberBillsPanel } from "@/components/staff/MemberBillsPanel";
import { staffCategoryLabel } from "@/components/admin/staffCategoryOptions";
import { hasStaffPermission, staffApi } from "@/lib/staffApi";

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
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T12:00:00Z`)
    : new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "numeric",
        month: "short",
        year: "numeric",
      });
};

const mobileDigits = (mobile: string) => mobile.replace(/\D/g, "").slice(-10);
const deliveryLabel = (status: string, channel: "email" | "whatsapp") => {
  switch (status) {
    case "sent": return "Sent";
    case "pending": return "Queued";
    case "failed": return "Retrying";
    case "needs_setup": return "Setup needed";
    case "skipped": return channel === "whatsapp" ? "Not opted in" : "No email";
    case "not_queued": return "Not queued";
    default: return status;
  }
};
const callTaskFilterHref = (status: "due" | "missed", assignedTo: string | null) => {
  const params = new URLSearchParams({ status });
  params.set("assignedTo", assignedTo ?? "__unassigned__");
  return `/staff/enquiries?${params.toString()}`;
};

function SalesCard({
  children,
  className = "",
  id,
  ariaLabel,
}: {
  children?: ReactNode;
  className?: string;
  id?: string;
  ariaLabel?: string;
}) {
  return (
    <div id={id} aria-label={ariaLabel} className={`scroll-mt-24 s360-card ${className}`}>
      {children}
    </div>
  );
}

function SectionHeading({
  eyebrow,
  title,
  count,
}: {
  eyebrow: string;
  title: string;
  count?: number;
}) {
  return (
    <div className="flex items-center justify-between border-b border-[#e9e9e5] px-4 py-3">
      <div>
        <p className="text-[9px] font-bold uppercase tracking-[.13em] text-[#858982]">{eyebrow}</p>
        <h2 className="mt-0.5 text-sm font-bold tracking-tight text-[#30332f]">{title}</h2>
      </div>
      {count !== undefined && (
        <span className="rounded-sm bg-[#f4f4f1] px-2 py-1 text-[10px] font-semibold tabular-nums text-[#70746d]">
          {count}
        </span>
      )}
    </div>
  );
}

function SalesDashboardContent() {
  const [canManageEnquiries, setCanManageEnquiries] = useState(false);
  const [canManageRenewals, setCanManageRenewals] = useState(false);
  const [staffName, setStaffName] = useState("");
  const [categoryCode, setCategoryCode] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void staffApi.me().then((staff) => {
      if (!active) return;
      setCanManageEnquiries(hasStaffPermission(staff.permissions, "enquiry.manage"));
      setCanManageRenewals(hasStaffPermission(staff.permissions, "client_renewals.manage"));
      setStaffName(staff.name);
      setCategoryCode(staff.staffCategory ? staffCategoryLabel(staff.staffCategory) : null);
    }).catch(() => {
      if (active) {
        setCanManageEnquiries(false);
        setCanManageRenewals(false);
      }
    });
    return () => { active = false; };
  }, []);
  const { data, isLoading, isError, refetch } = useGetStaffSalesDashboard(undefined, {
    query: {
      queryKey: getGetStaffSalesDashboardQueryKey(),
      refetchInterval: 15_000,
    },
  });
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [memberSheetOpen, setMemberSheetOpen] = useState(false);
  const [retryingInvoiceId, setRetryingInvoiceId] = useState<number | null>(null);
  const [invoiceRetryError, setInvoiceRetryError] = useState<string | null>(null);
  const retryInvoiceMutation = useRetryStaffSalesInvoice();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchTerm = appliedSearch.trim().toLowerCase();
  const summary = data?.summary;
  const retryInvoiceDelivery = async (bookingId: number) => {
    setRetryingInvoiceId(bookingId);
    setInvoiceRetryError(null);
    try {
      await retryInvoiceMutation.mutateAsync({ bookingId });
      await refetch();
    } catch (error) {
      setInvoiceRetryError(error instanceof Error ? error.message : "Could not retry invoice delivery.");
    } finally {
      setRetryingInvoiceId(null);
    }
  };

  // The header search deliberately uses the paid collections owned by this staff member.
  const collections = useMemo(
    () =>
      (data?.recentCollections ?? []).filter(
        (row) =>
          !searchTerm ||
          `${row.memberName} ${row.packageName}`.toLowerCase().includes(searchTerm),
      ),
    [data?.recentCollections, searchTerm],
  );

  const showCollections = () =>
    document.getElementById("collections")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAppliedSearch(search);
    window.requestAnimationFrame(showCollections);
  };

  const headerSearch = (
    <form onSubmit={submitSearch} className="flex min-w-0 w-full items-stretch gap-1.5 sm:max-w-[560px]">
      <label className="sr-only" htmlFor="sales-member-search">Search type</label>
      <select
        aria-label="Search type"
        value="member"
        disabled
        className="hidden h-8 shrink-0 rounded border border-zinc-300 bg-white px-2 text-[11px] text-zinc-700 disabled:opacity-100 sm:block"
      >
        <option value="member">Member Name</option>
      </select>
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
        <input
          id="sales-member-search"
          ref={searchInputRef}
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search"
          aria-label="Search your paid membership records by member name"
          data-testid="input-header-search"
          className="h-8 w-full rounded border border-zinc-300 bg-white pl-8 pr-2 text-center text-[12px] outline-none transition focus:border-[#ff6933]"
        />
      </div>
      <button
        type="submit"
        data-testid="button-header-search-go"
        className="h-8 shrink-0 rounded bg-[#ff6933] px-3 text-[11px] font-bold text-white transition hover:bg-[#e85a28]"
      >
        Go
      </button>
    </form>
  );

  const headerActions = (
    <>
      <button
        type="button"
        onClick={() => searchInputRef.current?.focus()}
        title="Search"
        aria-label="Focus search"
        data-testid="button-header-focus-search"
        className="grid h-8 w-8 place-items-center rounded-full text-zinc-600 hover:bg-zinc-100 hover:text-[#ff6933]"
      >
        <Search className="h-3.5 w-3.5" />
      </button>
    </>
  );

  return (
    <StaffLayout
      title="Collections & invoices"
      layoutVariant="branch"
      branchLabel={data?.branchName}
      headerSearch={headerSearch}
      actions={headerActions}
      onAddMember={() => setMemberSheetOpen(true)}
    >
      <SalesAddMemberSheet open={memberSheetOpen} onOpenChange={setMemberSheetOpen} salesDashboardDateRules />
      <div className="s360-home mx-auto max-w-[1500px] space-y-3">
        {isError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded border border-[#e8b8a5] bg-[#fff5f0] px-4 py-3 text-sm text-[#873e23]">
            <span className="flex items-center gap-2"><AlertCircle className="h-4 w-4" /> Sales information could not be loaded.</span>
            <button
              data-testid="button-retry-sales"
              onClick={() => void refetch()}
              className="rounded border border-[#e4b29b] bg-white px-3 py-1.5 text-xs font-bold hover:bg-[#fff0e7]"
            >
              Try again
            </button>
          </div>
        )}

        <div id="branch-top" className="scroll-mt-24">
          <Sales360Heading
            subtitle={`Live sales performance · ${data?.branchName ?? "Assigned branch"} · ${data?.month ?? "Current month"}`}
            staffName={staffName}
            categoryCode={categoryCode}
            right={
              <div data-testid="text-sales-branch" className="s360-card px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-[.1em] text-[#8a8e96]">Assigned branch</p>
                {isLoading ? <div className="mt-1 h-4 w-32 animate-pulse rounded bg-zinc-100" /> : (
                  <p className="mt-0.5 text-[12.5px] font-semibold text-[#1d1f24]">{data?.branchName ?? "Branch unavailable"}</p>
                )}
              </div>
            }
          />
        </div>

        <div className="s360-stats grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {(() => {
            const v = (node: ReactNode) => (isLoading ? <Skel /> : isError || !summary ? <Failed onRetry={() => void refetch()} /> : node);
            const ico = "h-[22px] w-[22px]";
            return (
              <>
                <StatCard testId="metric-sales" icon={<IndianRupee className={ico} />} label="Total Collections" value={v(summary && money(summary.collectionsInr))} detail={summary ? `${summary.paidMemberships} paid memberships owned by you` : undefined} />
                <StatCard testId="metric-sales-target" icon={<Target className={ico} />} label="Sales Target" value={v(summary && (summary.targetInr === null ? <Unavailable reason="Target not configured" /> : money(summary.targetInr)))} detail={summary && summary.targetInr !== null && summary.targetInr > 0 ? `${((summary.collectionsInr / summary.targetInr) * 100).toFixed(1)}% achieved` : "Target not configured"} />
                <StatCard testId="metric-pending-payments" icon={<Hourglass className={ico} />} label="Pending Payments" value={v(summary && money(summary.pendingPaymentsInr))} detail={summary ? `${summary.pendingPayments} awaiting completion` : undefined} />
                <StatCard testId="metric-paid-memberships" icon={<ClipboardList className={ico} />} label="New Memberships" value={v(summary?.paidMemberships)} detail="Paid collections owned by you" />
                {canManageRenewals && <StatCard testId="metric-renewals-due" icon={<RefreshCw className={ico} />} label="Renewals" href="/staff/client-renewals" value={v(summary && (summary.renewalsDue === null ? <Unavailable reason="Renewal data is not currently tracked" /> : summary.renewalsDue))} detail={summary?.renewalsDue === null ? "Not currently tracked" : "Standard memberships due"} />}
                {canManageEnquiries && <StatCard testId="metric-follow-ups-due" icon={<CalendarClock className={ico} />} label="Follow-ups Due" value={v(summary?.followUpsDue)} detail="Saved follow-up dates" />}
                {canManageEnquiries && <StatCard testId="metric-new-enquiries" icon={<UsersRound className={ico} />} label="Enquiries" href="/staff/leads" value={v(summary?.enquiries)} detail="Current-branch enquiries" />}
                {canManageEnquiries && <StatCard testId="metric-call-tasks" icon={<Phone className={ico} />} label="Call Tasks" href="/staff/enquiries" value={v(summary && `${summary.callTasksDue} due`)} detail={summary ? `${summary.callTasksMissed} missed` : undefined} />}
              </>
            );
          })()}
        </div>

        {(() => {
          const rows = data?.recentCollections ?? [];
          const days = lastDays(7);
          const trend = days.map((d) => ({ label: d.label, value: rows.filter((r) => istDay(r.paidAt) === d.key).reduce((s, r) => s + r.amountInr, 0) }));
          const pk = new Map<string, { name: string; value: number; count: number }>();
          for (const r of rows) { const e = pk.get(r.packageName) ?? { name: r.packageName, value: 0, count: 0 }; e.value += r.amountInr; e.count += 1; pk.set(r.packageName, e); }
          const ranked = [...pk.values()].sort((x, y) => y.value - x.value);
          const body = (node: ReactNode) => (isLoading ? <div className="m-4 h-[220px] animate-pulse rounded-lg bg-[#f6f6f7]" /> : isError ? <div className="grid h-[220px] place-items-center"><Failed onRetry={() => void refetch()} /></div> : node);
          return (
            <div className="s360-charts grid gap-4 lg:grid-cols-[1.7fr_1fr_1fr]">
              <Panel title="Collection Trend" icon={<TrendingUp className="h-4 w-4" />}>
                {body(<TrendChart data={trend} note="Your recent paid collections by payment time (IST), last 7 days. Covers the recent collections list only." />)}
              </Panel>
              <Panel title="Package Performance" icon={<Trophy className="h-4 w-4" />}>
                {body(<RankList rows={ranked} empty="No paid collections recorded yet." />)}
              </Panel>
              <Panel title="Collection Breakdown" icon={<Wallet className="h-4 w-4" />}>
                {body(<><Donut parts={[
                  ...ranked.slice(0, 4).map((r) => ({ name: r.name, value: r.value })),
                  ...(ranked.length > 4 ? [{ name: "Other packages", value: ranked.slice(4).reduce((total, row) => total + row.value, 0) }] : []),
                ]} empty="No paid collections recorded yet." /><p className="px-4 pb-3 text-[10.5px] text-[#8a8e96]">By package, recent collections. Payment method is not recorded.</p></>)}
              </Panel>
            </div>
          );
        })()}

        {canManageEnquiries && (isLoading ? (
          <SalesCard className="h-28 animate-pulse bg-white" ariaLabel="Loading call summary" />
        ) : data && summary && (
          <SalesCard className="overflow-hidden">
            <SectionHeading eyebrow="Call taskboard" title="Calls needing attention" />
            <div className="overflow-x-auto">
                <div className="min-w-[420px]">
                <div className="grid grid-cols-[minmax(0,1fr)_100px_100px] items-center gap-3 border-b border-[#efefeb] bg-[#fbfaf7] px-4 py-2 text-[9px] font-bold uppercase tracking-[.12em] text-[#858982]">
                  <span>Assigned teammate</span>
                  <span className="text-center">Due today · {summary.callTasksDue}</span>
                  <span className="text-center">Missed · {summary.callTasksMissed}</span>
                </div>
                {data.callTaskAssignees.length ? (
                  <ul className="divide-y divide-[#efefeb]">
                    {data.callTaskAssignees.map((assignee, index) => (
                      <li
                        key={assignee.assignedTo ?? "unassigned"}
                        data-testid={`row-call-assignee-${assignee.assignedTo ? index : "unassigned"}`}
                        className="grid grid-cols-[minmax(0,1fr)_100px_100px] items-center gap-3 px-4 py-2.5"
                      >
                        <span className="truncate text-xs font-semibold text-[#30332f]">
                          {assignee.assignedTo ?? "Unassigned"}
                        </span>
                        <Link
                          href={callTaskFilterHref("due", assignee.assignedTo)}
                          aria-label={`Show ${assignee.due} calls due today for ${assignee.assignedTo ?? "unassigned calls"}`}
                          data-testid={`link-sales-calls-due-${assignee.assignedTo ? index : "unassigned"}`}
                          className="rounded border border-[#e8e8e2] bg-[#fbfaf7] px-3 py-1.5 text-center text-sm font-bold tabular-nums text-[#a64d31] transition hover:border-[#e7a18c] hover:bg-[#fff8f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6933]"
                        >
                          {assignee.due}
                        </Link>
                        <Link
                          href={callTaskFilterHref("missed", assignee.assignedTo)}
                          aria-label={`Show ${assignee.missed} missed calls for ${assignee.assignedTo ?? "unassigned calls"}`}
                          data-testid={`link-sales-calls-missed-${assignee.assignedTo ? index : "unassigned"}`}
                          className="rounded border border-[#e8e8e2] bg-[#fbfaf7] px-3 py-1.5 text-center text-sm font-bold tabular-nums text-[#a64d31] transition hover:border-[#e7a18c] hover:bg-[#fff8f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6933]"
                        >
                          {assignee.missed}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p data-testid="text-sales-calls-empty" className="px-4 py-4 text-xs text-[#747b73]">
                    No calls need attention right now.
                  </p>
                )}
              </div>
            </div>
          </SalesCard>
        ))}

        <div className="grid gap-3 xl:grid-cols-[1.15fr_.85fr]">
          <SalesCard id="collections" className="overflow-hidden">
            <SectionHeading eyebrow="Latest activity" title="Recent payment collections" count={collections.length} />
            {isLoading ? (
              <div className="space-y-3 p-4">
                {[1, 2, 3].map((index) => <div key={index} className="h-10 animate-pulse rounded bg-[#f3f3ef]" />)}
              </div>
            ) : collections.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-xs">
                  <thead className="bg-[#f8f8f6] text-[9px] font-bold uppercase tracking-[.12em] text-[#858982]">
                    <tr>
                      <th className="px-4 py-2.5">Member</th>
                      <th className="px-3 py-2.5">Package</th>
                      <th className="px-3 py-2.5">Paid</th>
                      <th className="px-4 py-2.5 text-right">Amount</th>
                      <th className="px-4 py-2.5">Invoice delivery</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#efefeb]">
                    {collections.map((row) => (
                      <tr key={row.id} data-testid={`row-collection-${row.id}`} className="transition-colors hover:bg-[#fafaf8]">
                        <td className="px-4 py-3 font-semibold text-[#30332f]">{row.memberName}</td>
                        <td className="px-3 py-3 text-[#72766f]">{row.packageName}</td>
                        <td className="whitespace-nowrap px-3 py-3 text-[#72766f]">{dateTime(row.paidAt)}</td>
                        <td className="px-4 py-3 text-right font-bold tabular-nums text-[#548341]">{money(row.amountInr)}</td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-[#30332f]">
                            {row.invoiceNumber
                              ? `Bill ${row.invoiceNumber}`
                              : row.invoiceStatus === "failed"
                                ? "Invoice needs attention"
                                : row.invoiceStatus === "not_queued"
                                  ? "Delivery not queued"
                                  : "Preparing invoice"}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[#72766f]">
                            <span className="inline-flex items-center gap-1" title={`Email: ${deliveryLabel(row.emailDeliveryStatus, "email")}`}>
                              <Mail className="h-3 w-3" /> Email · {deliveryLabel(row.emailDeliveryStatus, "email")}
                            </span>
                            <span className="inline-flex items-center gap-1" title={`WhatsApp: ${deliveryLabel(row.whatsappDeliveryStatus, "whatsapp")}`}>
                              <MessageCircle className="h-3 w-3" /> WhatsApp · {deliveryLabel(row.whatsappDeliveryStatus, "whatsapp")}
                            </span>
                            {([row.invoiceStatus, row.emailDeliveryStatus, row.whatsappDeliveryStatus].includes("failed") ||
                              [row.emailDeliveryStatus, row.whatsappDeliveryStatus].includes("needs_setup")) && (
                              <button
                                type="button"
                                onClick={() => void retryInvoiceDelivery(row.id)}
                                disabled={retryingInvoiceId === row.id}
                                className="font-semibold text-[#b54f30] underline underline-offset-2 disabled:opacity-50"
                                data-testid={`button-retry-invoice-${row.id}`}
                              >
                                {retryingInvoiceId === row.id ? "Retrying…" : "Retry"}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="px-5 py-10 text-center">
                <div className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-[#f3f3ef] text-[#7a8077]">
                  <IndianRupee className="h-5 w-5" />
                </div>
                <p className="mt-3 text-sm font-bold text-[#394033]">
                  {searchTerm ? "No matching collections" : "No collections recorded yet"}
                </p>
                <p className="mt-1 text-xs text-[#81877b]">Your paid memberships will appear here.</p>
              </div>
            )}
            {invoiceRetryError && (
              <p role="alert" className="border-t border-red-100 bg-red-50 px-4 py-2 text-xs text-red-700">
                {invoiceRetryError}
              </p>
            )}
            <div className="border-t border-[#e9e9e5]">
              <SectionHeading
                eyebrow="GYMCO bills"
                title="Recent paid desk bills"
                count={data?.recentDeskBills.length ?? 0}
              />
              {isLoading ? (
                <div className="m-4 h-16 animate-pulse rounded bg-[#f3f3ef]" role="status" aria-label="Loading desk bill collections" />
              ) : data?.recentDeskBills.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[620px] text-left text-xs">
                    <thead className="bg-[#f8f8f6] text-[9px] font-bold uppercase tracking-[.12em] text-[#858982]">
                      <tr>
                        <th className="px-4 py-2.5">Member</th>
                        <th className="px-3 py-2.5">Bill item</th>
                        <th className="px-3 py-2.5">Recorded</th>
                        <th className="px-3 py-2.5">Payment mode</th>
                        <th className="px-4 py-2.5 text-right">Paid</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#efefeb]">
                      {data.recentDeskBills.map((bill) => (
                        <tr key={bill.id} data-testid={`row-desk-bill-${bill.id}`}>
                          <td className="px-4 py-3 font-semibold text-[#30332f]">{bill.memberName}</td>
                          <td className="px-3 py-3 text-[#72766f]">{bill.item}</td>
                          <td className="whitespace-nowrap px-3 py-3 text-[#72766f]">{dateTime(bill.paidAt)}</td>
                          <td className="px-3 py-3 text-[#72766f]">
                            {bill.paymentModes.map((payment) => payment.mode).filter(Boolean).join(", ") || "Not recorded"}
                          </td>
                          <td className="px-4 py-3 text-right font-bold tabular-nums text-[#548341]">{money(bill.amountInr)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="px-5 py-6 text-center text-xs text-[#81877b]">
                  Paid GYMCO desk bills you created this month will appear here.
                </p>
              )}
            </div>
          </SalesCard>

          {canManageEnquiries && <SalesCard className="overflow-hidden">
            <SectionHeading eyebrow="Work queue" title="Follow-ups" count={data?.followUps.length ?? 0} />
            {isLoading ? (
              <div className="space-y-3 p-4">
                {[1, 2, 3].map((index) => <div key={index} className="h-14 animate-pulse rounded bg-[#f3f3ef]" />)}
              </div>
            ) : data?.followUps.length ? (
              <ul className="divide-y divide-[#efefeb]">
                {data.followUps.map((item) => {
                  const digits = mobileDigits(item.mobile);
                  return (
                    <li key={item.id} data-testid={`row-followup-${item.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-[#fafaf8]">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${item.callTag === "hot" ? "bg-[#d46b3e]" : item.callTag === "warm" ? "bg-[#d5a747]" : "bg-[#96a08b]"}`} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-[#30332f]">{item.memberName}</p>
                        <p className="mt-1 text-[10px] text-[#81877b]">
                          {item.callTag ? `${item.callTag} · ` : ""}{item.status} · {dateOnly(item.followUpAt)}
                        </p>
                      </div>
                      {item.mobile && (
                        <div className="flex gap-1.5">
                          <a
                            data-testid={`link-call-followup-${item.id}`}
                            aria-label={`Call ${item.memberName}`}
                            href={`tel:${item.mobile}`}
                            className="grid h-8 w-8 place-items-center rounded-full border border-[#e6e6e2] text-[#5b6654] transition hover:border-[#e7a18c] hover:text-[#ff6933]"
                          >
                            <Phone className="h-3.5 w-3.5" />
                          </a>
                          {digits.length === 10 && (
                            <a
                              data-testid={`link-whatsapp-followup-${item.id}`}
                              aria-label={`Message ${item.memberName} on WhatsApp`}
                              href={`https://wa.me/91${digits}`}
                              target="_blank"
                              rel="noreferrer"
                              className="grid h-8 w-8 place-items-center rounded-full border border-[#e6e6e2] text-[#5b6654] transition hover:border-[#e7a18c] hover:text-[#ff6933]"
                            >
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </a>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="px-5 py-10 text-center">
                <CalendarClock className="mx-auto h-5 w-5 text-[#99a28f]" />
                <p className="mt-3 text-sm font-bold text-[#394033]">Nothing due in your queue</p>
                <p className="mt-1 text-xs text-[#81877b]">Saved follow-up dates will show here.</p>
              </div>
            )}
          </SalesCard>}
        </div>

        <div className="grid gap-3 xl:grid-cols-2">
          {canManageEnquiries && <SalesCard id="enquiries" className="overflow-hidden">
            <SectionHeading eyebrow="Member pipeline" title="Recent enquiries" count={data?.recentEnquiries.length ?? 0} />
            {isLoading ? (
              <div className="space-y-3 p-4">
                {[1, 2, 3].map((index) => <div key={index} className="h-10 animate-pulse rounded bg-[#f3f3ef]" />)}
              </div>
            ) : data?.recentEnquiries.length ? (
              <div className="divide-y divide-[#efefeb]">
                {data.recentEnquiries.map((item) => (
                  <div key={item.id} data-testid={`row-enquiry-${item.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-[#fafaf8]">
                    <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#fff1eb] text-[10px] font-extrabold text-[#a64d31]">
                      {item.memberName.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-[#30332f]">{item.memberName}</p>
                      <p className="mt-0.5 text-[10px] text-[#81877b]">{item.mobile} · {dateOnly(item.createdAt)}</p>
                    </div>
                    <span className="rounded-full border border-[#e5e5e1] bg-[#f8f8f6] px-2 py-1 text-[9px] font-bold capitalize text-[#687061]">
                      {item.status}
                    </span>
                    {item.mobile && (
                      <a
                        data-testid={`link-call-enquiry-${item.id}`}
                        href={`tel:${item.mobile}`}
                        aria-label={`Call ${item.memberName}`}
                        className="grid h-8 w-8 place-items-center rounded-full text-[#67735e] hover:bg-[#fff1eb] hover:text-[#ff6933]"
                      >
                        <Phone className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="px-5 py-9 text-center">
                <Search className="mx-auto h-5 w-5 text-[#99a28f]" />
                <p className="mt-2 text-sm font-bold text-[#394033]">No enquiries recorded yet</p>
                <p className="mt-1 text-xs text-[#81877b]">New branch enquiries will appear here.</p>
              </div>
            )}
          </SalesCard>}
          <SalesCard className="flex items-start gap-3 bg-[#fbfaf7] p-5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded bg-[#f3e9e0] text-[#9d684d]">
              <ArrowDownRight className="h-[18px] w-[18px]" />
            </span>
            <div>
              <p className="text-[9px] font-bold uppercase tracking-[.13em] text-[#9d755e]">Data note</p>
              <h3 className="mt-1 text-sm font-bold text-[#34382f]">Only verified workspace data</h3>
              <p className="mt-1 max-w-lg text-xs leading-relaxed text-[#77796f]">
                Header search covers your recent paid membership collections. Sales targets and renewal totals remain unavailable until reliable data is configured.
              </p>
            </div>
          </SalesCard>
        </div>
        <SalesCard className="p-5">
          <MemberBillsPanel
            load={staffApi.memberProfiles.bills}
            loadBill={staffApi.memberProfiles.bill}
            loadPtMembershipPayments={staffApi.memberProfiles.ptOnlinePayments}
          />
        </SalesCard>
      </div>
    </StaffLayout>
  );
}

export default function SalesDashboard() {
  return (
    <PermissionGate perm="sales.dashboard">
      <SalesDashboardContent />
    </PermissionGate>
  );
}
